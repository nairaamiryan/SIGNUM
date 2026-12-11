# Guided data collection

Signed-in users record landmark sequences of dictionary signs on `/collect`. The recordings
are used to train SPOTER on more Armenian data. **No video is stored**, only the positions
of the hand and body points, and only after the user ticks the consent box.

## Recording (web)

1. Sign in, tick the consent box and pick a sign: a dictionary entry (identified by its Eastern
   Armenian text; the hy-AM / hy-WM switch only changes how it is shown) or a sign that a user
   created (see below).
2. Turn the camera on and press **Record**. After a 3-second countdown the page records at most
   3 seconds (about 10 frames per second, the same rate as the live recognition).
3. The recording is checked before it is saved, in the browser and again on the server
   (`web/lib/collection.ts`). It is rejected with a message when it is shorter than 1 second,
   the hands are visible in fewer than half of the frames (or in fewer than 6), the upper
   body is missing in more than 30% of the frames, or several people are in view.
4. Every sign in the list shows how many recordings it has in total (everyone's). The panel of
   the selected sign shows the progress towards the minimum of **5** (`COLLECT_MIN_RECORDINGS`)
   and the user's own recordings. **Next sign that is missing** jumps to the sign with the
   fewest recordings. There is no limit of recordings per user and sign.

## New signs

When the search finds nothing, the list offers **Create sign** for the typed word (letters,
digits, single spaces or hyphens, up to 40 characters). The text is stored in upper case with the
reformed spelling of "ԵՎ" (`normalizeSignName` in `web/lib/customSigns.ts`), so the same word
typed twice is one sign. A word that is a dictionary sign in either variant selects that sign
instead of creating a copy. The new sign is selected at once and is shown to every user, in both
variants with the same text.

Created signs live in the table `custom_signs` (migration `20261209000000`); the routes are
`GET/POST /api/signs`. `POST /api/recordings` accepts a sign of the dictionary or of that table.
Their recordings are stored in `landmark_recordings` like all the others and are part of the
progress and of the export.

Recordings live in the table `landmark_recordings` (migration `20261206000000`). Frames are
`{"l": 21 x [x, y] | null, "r": 21 x [x, y] | null, "p": 17 x [x, y] | null}`: left hand,
right hand and the first 17 pose points, in the same image coordinates the live recognition
sends. Run `npm run db:migrate` on every database.

## Export to SPOTER (gesture-service)

`GET /api/internal/recordings?offset=&limit=` (header `x-service-key`) returns the recordings
page by page, without any user data. `scripts/export_recordings.py` reads them and writes
`train.pt`, `test.pt` and `label_map.json`, built the same way as live recognition and
`prepare_dataset.py` (54 landmarks, SPOTER normalization, 108 values per frame):

```bash
cd gesture-service
python scripts/export_recordings.py --api_url https://<website> --api_key "$SERVICE_API_KEY" \
    --output_dir data/collected --label_map path/to/label_map.json
python scripts/train_spoter.py --train_data data/collected/train.pt \
    --test_data data/collected/test.pt --label_map data/collected/label_map.json
```

- Signs with fewer than 5 valid recordings are left out (`--min_per_gloss`).
- With `--label_map` the class indices of an existing model are kept and signs that are not
  in it are skipped. Without it a new label map is built (it fits only a model trained on it).
- `--merge_dir data` puts the splits of another folder (for example the Slovo data) in front of
  the collected ones; it needs `--label_map`.
- `--input recordings.json` reads a saved copy of the endpoint answer instead of the website.
- About 20% of the recordings of each sign (at least one) go to `test.pt`, chosen with `--seed`.

A created sign is a new class: a model trained on the existing label map skips it (with a
warning), so train on a label map built from the export (without `--label_map`) to include
created signs. To list the words in the animation dictionary as well, add them to the vocabulary
(`spoter/label_map.py`, then `scripts/export_dictionary.py`).

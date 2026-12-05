# Guided data collection (KAN-50)

Signed-in users record landmark sequences of dictionary signs on `/collect`. The recordings
are used to train SPOTER on more Armenian data. **No video is stored**, only the positions
of the hand and body points, and only after the user ticks the consent box.

## Recording (web)

1. Sign in, tick the consent box and pick a sign (the Eastern Armenian text of a
   dictionary entry; the hy-AM / hy-WM switch only changes how it is shown).
2. Turn the camera on and press **Record**. After a 3-second countdown the page records at most
   3 seconds (about 10 frames per second, the same rate as the live recognition).
3. The recording is checked before it is saved, in the browser and again on the server
   (`web/lib/collection.ts`). It is rejected with a message when it is shorter than 1 second,
   the hands are visible in fewer than half of the frames (or in fewer than 6), the upper
   body is missing in more than 30% of the frames, or several people are in view.
4. Progress is shown per sign: the number of recordings of everyone out of the minimum of
   **5** (`COLLECT_MIN_RECORDINGS`) and the user's own. **Next sign that is missing** jumps to
   the sign with the fewest recordings. A user can save at most 30 recordings per sign.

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

Only the 115 signs of the dictionary can be recorded for now. A new word has to be added to
the vocabulary (`spoter/label_map.py`, then `scripts/export_dictionary.py`) first.

# Sign dictionary (`/dictionary`)

A searchable dictionary of the supported signs. Each sign plays as a lightweight 2D skeleton
animation (two hands and the upper body, drawn on a `<canvas>`) made from MediaPipe landmarks of
`karinversan/slovo-full-landmarks`. The page is public (guests and logged-in users).

## Data

| What | Where |
| --- | --- |
| Catalog (id, hy-AM, hy-WM, category) | `web/lib/dictionary/catalog.json` (generated, committed) |
| One animation per sign | `web/public/dictionary/<id>.json` (generated, committed) |
| List of exported animations | `web/public/dictionary/manifest.json` |

The ids and spellings come from `gesture-service/spoter/label_map.py` (hy-AM is the canonical
spelling, hy-WM is the classical-orthography form). The categories are set in
`gesture-service/scripts/export_dictionary.py`.

## Generating the files (one time)

Needs only the standard library (no torch), so it also runs on Windows:

```powershell
cd gesture-service
pip install datasets                                # if it is not installed yet
python scripts/download_dataset.py                  # once: saves data/slovo-landmarks
python scripts/export_dictionary.py                 # uses data/slovo-landmarks
python scripts/export_dictionary.py --catalog-only  # only the catalog
python scripts/export_dictionary.py --only privet,spasibo
python scripts/export_dictionary.py --force         # export existing files again
```

Without a local dataset the script falls back to the Hugging Face datasets-server API, which is
slow and often answers 503/422, so the local dataset is recommended. Signs that already have a
file are skipped, so an interrupted run can simply be started again.

For every sign it takes the cleanest sequence (upper body tracked, hands visible), trims it to
the signing part, thins it to at most 75 frames, smooths it and normalises it (centered on the
neck, 1 unit = shoulder width). Signs with no animation are listed at the end of the run with the reason (not in the dataset,
or no clean sample) and are left out of the catalog, so the dictionary only lists signs that can
be played (`--catalog-only` writes the catalog of every sign of the vocabulary instead). A few
signs are found under a close dataset name (`DATASET_ALIASES` in the script, e.g. "глаза" ->
"глаз"). Many words of `label_map.py` (for example "мама", "спасибо", "нет") are not classes of the
Slovo dataset, so they have no animation; they need another source or a recording.

### Animation file format (version 1)

```json
{ "v": 1, "id": "privet", "gloss": "ԲԱՐԵՎ", "fps": 25,
  "frames": [[left_hand, right_hand, pose], ...] }
```

Coordinates are integers (x1000). `left_hand` / `right_hand` are 42 numbers (21 MediaPipe hand
points, x then y) or `null` when the hand is not visible; `pose` is 24 numbers (12 upper-body
points in the SPOTER order: nose, neck, right/left eye, right/left ear, right/left shoulder,
right/left elbow, right/left wrist).

## Serving the files

* **Local:** the files are served from `web/public/dictionary/` at `/dictionary/<id>.json`.
* **Production (Cloudflare R2):** upload the folder to a public R2 bucket and set

  ```
  NEXT_PUBLIC_DICTIONARY_BASE_URL=https://<your-r2-public-domain>/dictionary
  ```

  in the web environment (Vercel) and redeploy. When the variable is empty the page falls back to
  `/dictionary`. The bucket needs a CORS rule that allows `GET` from the site's origin.

  ```bash
  # for example with rclone (an "r2" remote configured for the bucket)
  rclone copy web/public/dictionary r2:<bucket>/dictionary --include "*.json"
  ```

# Recognition feedback and corrections

Signed-in users can flag a wrongly recognized sign or sentence and say what they meant. The
corrections are stored in PostgreSQL so that SPOTER and the language model can be improved later.

## Sending a correction (web)

- **Live captions** (`/`): every caption has a **Report / Correct** button. **History**
  (`/history`): every saved caption has the same button.
- The form asks for the correct sentence and, for each recognized sign, the sign that was meant,
  typed as free text (the dictionary words are only suggested, so a word that is not in the
  dictionary can be typed too). Leave a field empty for the signs that were right. At least one
  change is needed.
- Guests are sent to the login page.
- **Landmarks** (the hand and body points of the utterance, never video) stay in the memory of
  the browser for the last 60 seconds. They can be sent only with the correction of a **live**
  caption, and only when the user ticks the consent box in the form. The box is ticked
  by default when the account setting **Settings → Privacy → Send the movement with
  corrections** is on; the choice can be changed for every correction.

## What is stored (`recognition_feedback`, migration `20261207000000`)

`userId`, `sessionId`, `captionId`, `language` (`hy-AM` / `hy-WM`), `predictedText`,
`predictedGlosses`, `correctedText`, `correctedGlosses` (one sign per predicted sign; a dictionary word typed in
either variant is stored as its canonical Eastern Armenian text, any other word as typed), `landmarkSequence`, `glossSpans` (where each
sign is made, in milliseconds), `landmarksConsentAt`, `createdAt`. The account setting is
`users.feedbackOptIn` (off by default). Run `npm run db:migrate` on every database.

## Consent rules (enforced on the server, `POST /api/feedback`)

- The landmarks are stored only when the choice sent with the correction (`consent`) is `true`;
  when it is missing the account setting decides; `consent: false` always wins.
- Without consent the landmarks that arrived are dropped and the correction is saved without
  them. Landmarks without visible hands are dropped as well.
- Only the sessions and captions of the signed-in user can be corrected, at most 3 times each.

## Export for retraining

`GET /api/internal/feedback?offset=&limit=&language=` (header `x-service-key`) returns the
corrections page by page, without any user data. `gesture-service/scripts/export_feedback.py`
cuts every corrected sign out of the stored landmarks and writes `train.pt`, `test.pt` and
`label_map.json` in the same way as `export_recordings.py` (see `docs/data-collection.md`):

```bash
cd gesture-service
python scripts/export_feedback.py --api_url https://<website> --api_key "$SERVICE_API_KEY" \
    --language hy-AM --label_map path/to/label_map.json --output_dir data/feedback
```

Corrections without landmarks or without corrected signs are skipped for SPOTER (the corrected
sentences remain in the database). Signs with fewer than 5 corrections are left out. A corrected
sign that is not in the label map is skipped when `--label_map` is given; without it a new
class is created for it.

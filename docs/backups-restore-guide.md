# Backups: how to restore

**Rule: never restore over the live data without the owner's explicit OK.**
Every step below restores into a *separate* place first. Only the last section
touches live data, and only after you have checked the separate copy.

## What is backed up, and where

Every night at 3:30 a.m. (Toronto), the `backupDaily` function copies:

- the whole Firestore database (a managed export), and
- every file in Firebase Storage (receipts, PDFs, photos).

Two copies are kept, with the same layout in both:

| Copy | Where |
| --- | --- |
| Google Cloud | bucket `york-garage-pros-backups` (Toronto, private) |
| Off-site | Cloudflare R2 bucket `ygp-backups` |

Inside each bucket:

```
backups/<id>/firestore/...           database export (for "gcloud firestore import")
backups/<id>/storage-manifest.json   list of every file: { path, blob, size, contentType }
backups/<id>/COMPLETE                written last; no COMPLETE = unfinished backup
blobs/<md5>                          the file contents, stored once each
```

`<id>` looks like `2026-12-04T08-30-00Z` (UTC time of the backup). Files are
stored once by content (`blobs/<md5>`), so a file that never changes is not
copied again every night. The manifest says which blob belongs at which path.

Kept: every backup from the last 30 days, the first one of each of the last 12
months, and the first one of every year (forever). Older ones are deleted
automatically, in both copies.

Settings > Backups shows the latest backups, their size and status:
**OK** (both copies), **Google only** (the R2 copy failed) or **failed**. You
get a text if a backup or a restore test fails.

## 0. Test a restore (safe, any time)

Settings > Backups > **Test restore**. It:

1. creates a temporary database `restore-test-...`,
2. imports the latest complete backup into it and compares the document counts
   with the counts recorded at backup time,
3. checks that every file in the manifest exists, with the right size, in both
   Google and R2,
4. restores 10 random files into `restore-test/...` in the backup bucket and
   checks they are identical (md5), and reads one back from R2,
5. deletes the temporary database and the test files.

It also runs by itself on the 1st of each month. Live data is never touched.

If a test stopped halfway (for example a time-out), a leftover database may
remain. List and delete it:

```
gcloud firestore databases list --project york-garage-pros
gcloud firestore databases delete --database=restore-test-XXXX --project york-garage-pros
```

## 1. Restore the database into a separate database

Needs `gcloud`, logged in as the owner. Easiest: console.cloud.google.com >
project york-garage-pros > **Cloud Shell** (the `>_` button, top right), which
already has `gcloud` and `jq`. It works from a phone browser too.

```
# Pick the backup (look at Settings > Backups, or list them):
gcloud storage ls gs://york-garage-pros-backups/backups/

# Create a separate database and import the backup into it:
gcloud firestore databases create --database=restore-2026-12-04 \
  --location=northamerica-northeast2 --project york-garage-pros
gcloud firestore import gs://york-garage-pros-backups/backups/<id>/firestore \
  --database=restore-2026-12-04 --project york-garage-pros
```

Look at it in Firebase console > Firestore > (database list at the top) >
`restore-2026-12-04`. You can copy single documents back by hand from there.
Delete it when done (a named database costs a little while it exists):

```
gcloud firestore databases delete --database=restore-2026-12-04 --project york-garage-pros
```

## 2. Restore files into a separate folder

Download the manifest, then copy each blob to its original path under a test
folder. (Find the live bucket name in Firebase console > Storage, the
`gs://...` at the top.)

```
B=gs://york-garage-pros-backups
ID=<id>
gcloud storage cp $B/backups/$ID/storage-manifest.json manifest.json
jq -r '.files[] | [.blob, .path] | @tsv' manifest.json |
  while IFS=$'\t' read -r blob path; do
    gcloud storage cp "$B/$blob" "$B/restore/$ID/$path"
  done
```

For one file only (e.g. a lost receipt), find its line in `manifest.json` and
copy that one blob.

## 3. If the Google copy is gone: use R2

In the Cloudflare dashboard > R2 > `ygp-backups` you can browse and download any
object. For many files use `rclone` with an R2 API token (S3 type,
endpoint `https://<account-id>.r2.cloudflarestorage.com`):

```
rclone copy r2:ygp-backups/backups/<id> ./backup-<id>
rclone copy r2:ygp-backups/blobs ./blobs
```

To import the database from R2, first upload the `firestore` folder to any
Google Cloud Storage bucket in the project, then use step 1 with that path.
Files: as in step 2, using the local `blobs` folder and the manifest.

## 4. Restoring over live data (owner's explicit OK only)

Only after steps 1–2 show the backup is the right one, and the owner has said
yes in writing for this specific restore:

1. Take a fresh backup first (Settings > **Back up now**) so the current state
   can be recovered if the restore was a mistake.
2. Database: `gcloud firestore import gs://york-garage-pros-backups/backups/<id>/firestore --project york-garage-pros`
   (no `--database` = the live database). This **overwrites** documents with
   the same ids and **keeps** documents created after the backup; it does not
   delete them.
3. Files: as step 2, but copy to the live bucket at `$path` instead of
   `restore/$ID/$path`. Existing files with the same path are overwritten.

There is deliberately no button or function that restores over live data.

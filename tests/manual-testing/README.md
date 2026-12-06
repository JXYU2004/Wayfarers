# Manual localhost database checks

Open these SQL files in pgAdmin's Query Tool on **Wayfarers Local → postgres**.
Run `npm run supabase:start` first. These are manual tools, outside the migration
directory; they do not add application RPCs or change UI/draft logic.

| File | Use |
| --- | --- |
| `forms.sql` | Inspect Forms with their interests, trip, destinations and preferences. |
| `locations.sql` | List the shared Location lookup. |
| `unused-locations.sql` | List Locations with no referencing Destination, using a LEFT OUTER JOIN. |
| `delete-unused-locations.sql` | Delete all Locations with no referencing Destination and return the deleted rows. |
| `info.sql` | Show one row per table: TABLE, PRIMARY KEY, FOREIGN KEYS and PURPOSE. |
| `delete-account.sql` | Run the entire file to delete the sole local Auth account and its owned data. |
| `update-form-component.sql` | Preview a selective update for the sole local account, then roll it back. Requires the #15 migration. |

`forms.sql` uses explicit `USING (form_id)` joins. A NATURAL JOIN would also compare
the `additional_travel_instructions` columns shared by the two preference tables,
which can hide valid data. Eight interests and two destinations produce 16 result
rows per complete Form. LEFT JOINs also preserve incomplete Forms for inspection.

## Clean up unused Locations

Run `unused-locations.sql` to inspect Locations left behind after Forms are
replaced or accounts are deleted. Run `delete-unused-locations.sql` to remove
all currently unreferenced Locations. Locations used by any user's Destination
remain. The deletion uses `NOT EXISTS`, equivalent to the inspection query's
LEFT OUTER JOIN with `WHERE d.location IS NULL`, and returns the deleted rows.

Both files run directly in Query Tool with F5; no UUID or helper setup is needed.
Deleting an account still leaves shared Locations in place until you run this
separate cleanup.

## Preview a selective update

After applying the #15 migration, open `update-form-component.sql`, edit the
component/value in its final SELECT and run the whole file with F5. It selects
the sole local Auth user, sets transaction-local claims and calls the RPC as
`authenticated`. The final ROLLBACK keeps your saved data unchanged. Replace
ROLLBACK with COMMIT only when you want to keep the change. Missing/multiple
accounts or a missing Form fail explicitly. This administrator-only local preview
does not replace real JWT authentication in the application.

See [supported paths and values](../../docs/database/form-components.md) for the complete
questionnaire contract, including `interests.hiddenGems` and whole arrays/objects.

## Schema information

Run `info.sql`. It defines and calls:

```sql
SELECT * FROM pg_temp.info();
```

The result is a plain four-column table, with no JSON. Primary keys and foreign
keys come from the actual database constraints. Foreign keys are comma-separated
text such as `form_id REFERENCES Form(form_id)`. Tables without foreign keys show
`None`. Purpose descriptions are maintained in this SQL helper. Results include
the referenced `auth.users` table and the restricted legacy archive.

Reload the updated file to replace an older session-local version of `info()`.

## Delete your local account

With exactly one local Auth account, the script selects it automatically. You do
not need to look up or paste a UUID. With no accounts, it returns zero deletion
counts. With multiple accounts, it stops without deleting anything.

1. Reopen `delete-account.sql` in Query Tool to load the current file from disk.
2. Run the **entire file** with F5. The final SELECT executes the deletion:

   ```sql
   SELECT * FROM pg_temp.delete_local_account();
   ```

The pgAdmin administrator connection cannot identify your browser's anonymous
session. If multiple accounts exist, copy the UI's **Profile reference** and pass
it as the function argument in the final SELECT:

```sql
SELECT * FROM pg_temp.delete_local_account('YOUR-SUPABASE-USER-UUID'::uuid);
```

The file defines a session-local helper and calls it immediately. The helper
deletes only the selected `auth.users` row. ON DELETE CASCADE removes
that user's Form, dependent answers, owned archived profiles and cascading Auth
session/identity records. It returns deletion counts. Other accounts, unowned archived records,
shared Location entries and operational audit logs remain. The statement is atomic.

A direct administrator `DELETE FROM auth.users WHERE id = '...'::uuid` uses the
same database cascades. The helper adds local-connection checks and deletion counts.

For a preview, replace the final SELECT with this transaction block BEFORE running
the file:

```sql
BEGIN;
SELECT * FROM pg_temp.delete_local_account();
ROLLBACK;
```

The helper requires the `postgres` database login and rejects non-loopback TCP
connections. Use only the local server: a loopback address alone cannot distinguish
a local database from a tunnel to a remote database.

Deleting the Auth user prevents further saves under that identity, but pgAdmin
cannot clear credentials already held by your browser. To start entirely fresh
immediately, clear cookies/site data for the local app and reload. Clearing local
storage also removes browser drafts. The existing **Start a new session and save
this draft** recovery action can be used when the application offers it; the SQL
helper does not change that UI or force an immediate recovery prompt.

The `pg_temp` functions exist only for the current SQL connection. Open a new Query
Tool tab/reconnect and reload their files before calling them again. These helpers
use invoker privileges and are not installed as part of hosted migrations.

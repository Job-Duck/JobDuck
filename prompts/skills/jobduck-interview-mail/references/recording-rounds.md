# Recording rounds from mail

Read this in step 8, after the user confirmed the one-line summary of what you will write. These are the calls the interview skill uses to record outcomes, with `source: "user"` on every write.

1. **A round**, scheduled or set: `record_interview` with `application_id`, `stage_type` (`information`, `phone_screen`, `online_assessment`, `hiring_manager`, `technical`, `behavioral`, `system_design`, `onsite`, `take_home`, `other`), `scheduled_at` from the verbatim date, and a `note` with the format. `get_application` first, so a round already recorded is not added twice.
2. **A round's result** the mail states: `update_interview` with its `event_id` and `outcome`.
3. **An offer**: `record_interview` with `kind: "offered"` and `stage_type` `verbal` or `written`.
4. `update_status` to `interviewing` or `offered` only when the application's status is behind.

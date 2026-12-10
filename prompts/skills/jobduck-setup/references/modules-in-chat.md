# Picking modules in chat

Read this only when the user cannot use the setup wizard: no display, a remote shell, or `jobduck dashboard` failed. Otherwise the wizard's module step does this.

Ask once:

> Which parts of Job Duck do you want?
>
> 1. **cv**: build your profile and write CVs from it (nothing else)
> 2. **find**: search for postings that fit you
> 3. **track**: keep your applications in a local database with a dashboard
> 4. **apply**: fill and submit applications for you (turns on find and track too)
> 5. **interview**: prepare for interviews on your tracked applications
> 6. **network**: find the recruiter, hiring manager and founders behind an application and send each a personal intro after your OK

Resolve the answer before writing it:

- `apply` adds `find` and `track`, because applying needs postings to apply to and a place to record them.
- `interview` works best with `track`, since recording outcomes needs it; say so and let the user choose.

Set `[modules]` in `permissions.toml` to exactly the resolved set, with every other module `false`. Every module needs the profile, so Step 2 of the setup skill always runs next.

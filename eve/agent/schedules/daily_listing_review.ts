import { defineSchedule } from "eve/schedules";

export default defineSchedule({
  cron: "0 8 * * *",
  timezone: "Asia/Kolkata",
  content:
    "Run the scheduled daily FlatHunt AI listing review for the authenticated user session: load user preferences via get_user_profile, run analyse_listing and detect_duplicate_listings to re-evaluate stale listings (>30 days) and multi-photo duplicates, and highlight pending payment verification warnings.",
});

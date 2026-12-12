-- kind says how to reach a row. 'webpush' is a browser (endpoint is the push
-- service URL, with p256dh and auth keys). 'fcm' is the Android app: endpoint
-- holds its Firebase device token and p256dh and auth stay empty. Rows from
-- before this column are browsers.

ALTER TABLE push_subscriptions ADD COLUMN kind TEXT NOT NULL DEFAULT 'webpush';

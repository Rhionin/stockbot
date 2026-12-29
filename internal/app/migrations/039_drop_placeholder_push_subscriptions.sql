-- Older app builds registered push subscriptions under the placeholder user
-- 'user-1'. Devices register again under their real member on the next open.

DELETE FROM push_subscriptions WHERE user_id = 'user-1';

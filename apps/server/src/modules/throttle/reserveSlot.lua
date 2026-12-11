--[[
  reserveSlot: atomically reserve the exact send time for ONE email (plan §7).

  The returned slot satisfies, all at once:
    * per-sender minimum gap      (next-free timestamp per sender)
    * per-campaign gap            (next-free timestamp per campaign = the user's delay)
    * per-sender cap per window   (MAX_EMAILS_PER_HOUR_PER_SENDER)
    * per-campaign cap per window (the UI hourly limit, already clamped to the sender cap)
    * optional global cap         (MAX_EMAILS_PER_HOUR_GLOBAL, 0 = off)

  Windows are fixed clock windows: w = floor(t / windowMs). When the window that holds t is
  full, the slot jumps to the start of the next window. Nothing is ever dropped: an over-limit
  email simply gets a later slot. Because Redis runs scripts one at a time, 1000 concurrent
  callers get 1000 distinct, correctly spaced slots: no herd, no double booking.

  The clock is Redis TIME, so every worker instance shares one clock.

  Keys are built inside the script (window ids depend on the computed time), so it declares
  no KEYS. That is fine on a single Redis node; Redis Cluster would need hash tags so that
  all keys of one call live in the same slot.

  ARGV: 1 prefix, 2 senderId, 3 campaignId, 4 senderGapMs, 5 campaignGapMs,
        6 senderMax, 7 campaignMax, 8 globalMax (0 = off), 9 windowMs

  Returns { slotAt, deferred, hitSender, notify, window, notifyWindow (-1 = none), senderCount }
]]

local prefix      = ARGV[1]
local sender      = ARGV[2]
local campaign    = ARGV[3]
local senderGap   = tonumber(ARGV[4])
local campaignGap = tonumber(ARGV[5])
local senderMax   = tonumber(ARGV[6])
local campaignMax = tonumber(ARGV[7])
local globalMax   = tonumber(ARGV[8])
local W           = tonumber(ARGV[9])

local function num(v) return tonumber(v) or 0 end

local function cntSender(w)   return prefix .. ':cnt:s:' .. sender .. ':' .. w end
local function cntCampaign(w) return prefix .. ':cnt:c:' .. campaign .. ':' .. w end
local function cntGlobal(w)   return prefix .. ':cnt:g:' .. w end

local nfSender   = prefix .. ':nf:s:' .. sender
local nfCampaign = prefix .. ':nf:c:' .. campaign

-- Redis clock in ms.
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local nowWindow = math.floor(now / W)

-- Earliest time allowed by both gaps.
local t = math.max(now, num(redis.call('GET', nfSender)), num(redis.call('GET', nfCampaign)))
local first = math.floor(t / W)

-- Find the first window with room under every cap (bounded loop).
local hitSender = false
local senderFullNow = false -- the sender's cap is already used up in the window running now
local w = first
local found = false
for _ = 1, 10000 do
  w = math.floor(t / W)
  local s = num(redis.call('GET', cntSender(w)))
  local c = num(redis.call('GET', cntCampaign(w)))
  local g = 0
  if globalMax > 0 then g = num(redis.call('GET', cntGlobal(w))) end

  if s < senderMax and c < campaignMax and (globalMax == 0 or g < globalMax) then
    found = true
    break
  end
  if s >= senderMax then
    hitSender = true
    if w == nowWindow then senderFullNow = true end
  end
  t = (w + 1) * W -- jump to the start of the next window
end
if not found then
  return redis.error_reply('THROTTLE_NO_SLOT: no free window within 10000 windows')
end

-- Book it. Counters live until the end of the window after theirs.
local counterExpireAt = (w + 2) * W
local senderCount = redis.call('INCR', cntSender(w))
redis.call('PEXPIREAT', cntSender(w), counterExpireAt)
redis.call('INCR', cntCampaign(w))
redis.call('PEXPIREAT', cntCampaign(w), counterExpireAt)
if globalMax > 0 then
  redis.call('INCR', cntGlobal(w))
  redis.call('PEXPIREAT', cntGlobal(w), counterExpireAt)
end

-- Next free times. They must outlive the slot itself (a slot can be several windows
-- ahead), so they expire one window after slot + gap rather than a fixed TTL from now.
redis.call('SET', nfSender, t + senderGap, 'PXAT', t + senderGap + W)
redis.call('SET', nfCampaign, t + campaignGap, 'PXAT', t + campaignGap + W)

-- Slack: one alert per sender per window, and only about the window running NOW: either this
-- reservation used up the sender's last slot in it, or it found the sender already full in it.
-- Booking ahead into future windows (a big campaign reserved all at once) does not alert;
-- if the cap is hit again once such a window is current, that window alerts then.
local notifyWindow = -1
if senderFullNow or (w == nowWindow and senderCount == senderMax) then
  notifyWindow = nowWindow
end
local notify = 0
if notifyWindow >= 0 then
  local flag = prefix .. ':notified:s:' .. sender .. ':' .. notifyWindow
  if redis.call('SET', flag, '1', 'NX', 'PX', 2 * W) then notify = 1 end
end

-- "Throttled" = the email waits for a later rate window than the current one. (Comparing
-- with `first` would miss emails queued behind an earlier deferral: once nf:s points into
-- the next window, their `first` is already that window.)
local deferred = 0
if w > nowWindow then deferred = 1 end

local hit = 0
if hitSender then hit = 1 end

return { t, deferred, hit, notify, w, notifyWindow, senderCount }

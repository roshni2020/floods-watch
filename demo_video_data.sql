-- Load Demo Video Data (No API Keys Needed)
-- Run this: psql -U silentflood -d silentflood -f demo_video_data.sql

INSERT INTO video_streams (video_id, source, channel_name, title, url, status, started_at, thumbnail_url)
VALUES 
  ('demo_bbc', 'mock', 'BBC News', 'Breaking: Flood Alert in Nepal - Live Coverage', 'https://youtube.com/watch?v=demo1', 'live', NOW(), 'https://via.placeholder.com/320x180?text=BBC+News'),
  ('demo_alj', 'mock', 'Al Jazeera English', 'Nepal Flooding: Live Updates and Evacuation', 'https://youtube.com/watch?v=demo2', 'live', NOW(), 'https://via.placeholder.com/320x180?text=Al+Jazeera'),
  ('demo_rtr', 'mock', 'Reuters', 'Disaster Coverage: Bhote Koshi Rising', 'https://youtube.com/watch?v=demo3', 'live', NOW(), 'https://via.placeholder.com/320x180?text=Reuters')
ON CONFLICT (video_id) DO NOTHING;

-- BBC Transcript
INSERT INTO video_transcripts (video_id, segment_index, start_time_seconds, end_time_seconds, text, speaker, extraction_method, confidence_score)
VALUES
  ('demo_bbc', 0, 0, 30, 'Breaking news from Nepal. The Bhote Koshi river is rising rapidly. Authorities have issued evacuation orders for three districts.', 'BBC News Anchor', 'mock', 0.95),
  ('demo_bbc', 1, 30, 60, 'Our correspondent reports that water levels have risen approximately 2 meters in the last hour. This is not rainfall-related according to local authorities.', 'Correspondent', 'mock', 0.95),
  ('demo_bbc', 2, 60, 90, 'Approximately 50,000 people are being evacuated from the flood zone. Emergency services are working around the clock.', 'BBC News Anchor', 'mock', 0.95)
ON CONFLICT (video_id, segment_index) DO NOTHING;

-- Al Jazeera Transcript
INSERT INTO video_transcripts (video_id, segment_index, start_time_seconds, end_time_seconds, text, speaker, extraction_method, confidence_score)
VALUES
  ('demo_alj', 0, 0, 45, 'Al Jazeera reporting live from Kathmandu. The situation is deteriorating. Multiple villages downstream are at risk.', 'Al Jazeera Reporter', 'mock', 0.95),
  ('demo_alj', 1, 45, 120, 'Emergency shelters have been set up. The government has declared a state of emergency. We are seeing families gathering at higher ground.', 'Al Jazeera Reporter', 'mock', 0.95),
  ('demo_alj', 2, 120, 180, 'Local officials estimate that the wave will reach settlements approximately 60 kilometers downstream within the next hour.', 'Al Jazeera Reporter', 'mock', 0.92)
ON CONFLICT (video_id, segment_index) DO NOTHING;

-- Reuters Transcript
INSERT INTO video_transcripts (video_id, segment_index, start_time_seconds, end_time_seconds, text, speaker, extraction_method, confidence_score)
VALUES
  ('demo_rtr', 0, 0, 60, 'Reuters news: Flood warning in Nepal. The Bhote Koshi gauge shows unprecedented rise. No rainfall in the area. This is a silent flood event.', 'Reuters News', 'mock', 0.93),
  ('demo_rtr', 1, 60, 120, 'Scientists say the rapid rise indicates a landslide dam failure upstream. This type of event is particularly dangerous because it happens without warning.', 'Expert', 'mock', 0.90),
  ('demo_rtr', 2, 120, 180, 'District authorities confirm that evacuation is proceeding as planned. They estimate completion within four hours.', 'Official', 'mock', 0.94)
ON CONFLICT (video_id, segment_index) DO NOTHING;

-- BBC Alerts
INSERT INTO video_alerts (video_id, alert_type, severity, timestamp_seconds, detected_text, confidence)
VALUES
  ('demo_bbc', 'flood_mentioned', 'critical', 0, 'The Bhote Koshi river is rising rapidly', 0.95),
  ('demo_bbc', 'evacuation_order', 'critical', 5, 'Authorities have issued evacuation orders for three districts', 0.95),
  ('demo_bbc', 'casualty_report', 'warning', 80, '50,000 people are being evacuated from the flood zone', 0.95)
ON CONFLICT DO NOTHING;

-- Al Jazeera Alerts
INSERT INTO video_alerts (video_id, alert_type, severity, timestamp_seconds, detected_text, confidence)
VALUES
  ('demo_alj', 'flood_mentioned', 'critical', 0, 'The situation is deteriorating', 0.85),
  ('demo_alj', 'evacuation_order', 'warning', 45, 'Emergency shelters have been set up. Government declared state of emergency', 0.90),
  ('demo_alj', 'location_specific', 'warning', 150, 'wave will reach settlements 60 kilometers downstream within the next hour', 0.88)
ON CONFLICT DO NOTHING;

-- Reuters Alerts
INSERT INTO video_alerts (video_id, alert_type, severity, timestamp_seconds, detected_text, confidence)
VALUES
  ('demo_rtr', 'flood_mentioned', 'critical', 0, 'Flood warning. Bhote Koshi gauge shows unprecedented rise', 0.93),
  ('demo_rtr', 'alert_type', 'critical', 60, 'landslide dam failure upstream', 0.90),
  ('demo_rtr', 'evacuation_order', 'warning', 150, 'evacuation is proceeding as planned', 0.94)
ON CONFLICT DO NOTHING;

-- View results
SELECT 'Demo data loaded successfully!' as status;
SELECT COUNT(*) as video_count FROM video_streams WHERE source = 'mock';
SELECT COUNT(*) as transcript_count FROM video_transcripts WHERE video_id LIKE 'demo_%';
SELECT COUNT(*) as alert_count FROM video_alerts WHERE video_id LIKE 'demo_%';

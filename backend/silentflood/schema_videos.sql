-- ==========================================================================
-- Live Video Coverage & Transcript Library Schema
-- Add this to backend/silentflood/ as schema_videos.sql
-- Include it in init_db() to load automatically
-- ==========================================================================

-- Videos: live and archived news coverage
CREATE TABLE IF NOT EXISTS video_streams (
    video_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source               VARCHAR(50),           -- 'youtube', 'twitter', 'news_channel', 'rtmp'
    channel_name         VARCHAR(255),          -- "BBC News", "Al Jazeera Nepal"
    title                VARCHAR(500),
    url                  VARCHAR(2000),         -- YouTube, Twitch, or stream URL
    status               VARCHAR(20),           -- 'live', 'scheduled', 'ended'
    started_at           TIMESTAMP,
    ended_at             TIMESTAMP,
    thumbnail_url        VARCHAR(2000),
    duration_seconds     INTEGER,
    view_count           INTEGER,
    language             VARCHAR(10) DEFAULT 'en',
    keywords             TEXT[],                -- ['flood', 'disaster', 'nepal']
    region               VARCHAR(100),          -- 'Nepal', 'Southeast Asia', etc
    created_at           TIMESTAMP DEFAULT NOW(),
    updated_at           TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_video_streams_status ON video_streams(status);
CREATE INDEX idx_video_streams_started ON video_streams(started_at DESC);
CREATE INDEX idx_video_streams_channel ON video_streams(channel_name);
CREATE INDEX idx_video_streams_source ON video_streams(source);


-- Transcripts: extracted text from videos with timestamps
CREATE TABLE IF NOT EXISTS video_transcripts (
    transcript_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    video_id             UUID NOT NULL REFERENCES video_streams(video_id) ON DELETE CASCADE,
    segment_index        INTEGER,               -- 0, 1, 2... for chunked transcripts
    start_time_seconds   INTEGER,               -- where this segment starts in video
    end_time_seconds     INTEGER,
    text                 TEXT NOT NULL,
    speaker              VARCHAR(255),          -- if available
    language             VARCHAR(10) DEFAULT 'en',
    extraction_method    VARCHAR(50),           -- 'youtube_captions', 'whisper', 'assemblyai'
    confidence_score     FLOAT DEFAULT 0.95,    -- 0-1
    extracted_at         TIMESTAMP DEFAULT NOW(),
    UNIQUE(video_id, segment_index)
);

CREATE INDEX idx_transcripts_video ON video_transcripts(video_id);
CREATE INDEX idx_transcripts_text ON video_transcripts USING GIN(to_tsvector('english', text));
CREATE INDEX idx_transcripts_time ON video_transcripts(start_time_seconds);


-- Keywords/entities detected in transcript
CREATE TABLE IF NOT EXISTS transcript_entities (
    entity_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transcript_id        UUID NOT NULL REFERENCES video_transcripts(transcript_id) ON DELETE CASCADE,
    entity_type          VARCHAR(50),           -- 'location', 'person', 'organization', 'keyword'
    entity_value         VARCHAR(255),
    start_pos            INTEGER,               -- character position in text
    end_pos              INTEGER,
    confidence           FLOAT
);

CREATE INDEX idx_entities_transcript ON transcript_entities(transcript_id);
CREATE INDEX idx_entities_type ON transcript_entities(entity_type);
CREATE INDEX idx_entities_value ON transcript_entities(entity_value);


-- Alerts detected in video content
CREATE TABLE IF NOT EXISTS video_alerts (
    alert_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    video_id             UUID NOT NULL REFERENCES video_streams(video_id) ON DELETE CASCADE,
    transcript_id        UUID REFERENCES video_transcripts(transcript_id),
    alert_type           VARCHAR(50),           -- 'flood_mention', 'evacuation_order', 'emergency_broadcast', 'casualty_report'
    severity             VARCHAR(20),           -- 'info', 'warning', 'critical'
    timestamp_seconds    INTEGER,
    detected_text        TEXT,                  -- the relevant quote
    confidence           FLOAT,
    detected_at          TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_video_alerts_severity ON video_alerts(severity);
CREATE INDEX idx_video_alerts_video ON video_alerts(video_id);
CREATE INDEX idx_video_alerts_detected ON video_alerts(detected_at DESC);


-- Q&A history: questions asked about videos
CREATE TABLE IF NOT EXISTS video_qa_history (
    qa_id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_question        TEXT NOT NULL,
    video_ids            UUID[],                -- which videos were searched
    answer_text          TEXT,
    cited_transcript_ids UUID[],                -- which segments were cited
    context_length       INTEGER,               -- chars of transcript used
    model_used           VARCHAR(50),           -- 'gpt-4', 'claude', 'local'
    tokens_used          INTEGER,
    created_at           TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_qa_videos ON video_qa_history USING GIN(video_ids);
CREATE INDEX idx_qa_created ON video_qa_history(created_at DESC);


-- Video source configuration
CREATE TABLE IF NOT EXISTS video_sources_config (
    config_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_type          VARCHAR(50),           -- 'youtube_channel', 'twitter_account', 'rtmp_url'
    source_identifier    VARCHAR(500),          -- channel ID, username, or URL
    source_name          VARCHAR(255),
    api_key              VARCHAR(500),          -- will be encrypted at rest
    polling_enabled      BOOLEAN DEFAULT true,
    last_polled          TIMESTAMP,
    poll_interval_minutes INTEGER DEFAULT 5,
    keywords_filter      TEXT[],                -- ['flood', 'disaster'] - only fetch if mentioned
    language_filter      VARCHAR(10)[],         -- ['en', 'ne']
    created_at           TIMESTAMP DEFAULT NOW(),
    updated_at           TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_sources_enabled ON video_sources_config(polling_enabled);
CREATE INDEX idx_sources_type ON video_sources_config(source_type);


-- Transcript chunks with embeddings (for semantic search, optional)
CREATE TABLE IF NOT EXISTS transcript_embeddings (
    embedding_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transcript_id        UUID NOT NULL REFERENCES video_transcripts(transcript_id) ON DELETE CASCADE,
    chunk_index          INTEGER,
    chunk_text           VARCHAR(2000),
    embedding            VECTOR(1536) DEFAULT NULL,  -- OpenAI embeddings (requires pgvector)
    embedding_model      VARCHAR(50),
    created_at           TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_embeddings_transcript ON transcript_embeddings(transcript_id);
-- Vector index for similarity search: CREATE INDEX ON transcript_embeddings USING ivfflat (embedding vector_cosine_ops);


-- Statistics & monitoring
CREATE TABLE IF NOT EXISTS video_stats (
    stat_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    date                 DATE,
    total_streams        INTEGER,
    total_transcript_segments INTEGER,
    total_duration_hours FLOAT,
    keywords_detected    JSONB,                 -- {'flood': 15, 'alert': 8, ...}
    avg_confidence       FLOAT,
    regions_covered      TEXT[],
    created_at           TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_stats_date ON video_stats(date DESC);


-- View: Active live streams
CREATE OR REPLACE VIEW v_active_streams AS
SELECT
    v.video_id,
    v.channel_name,
    v.title,
    v.url,
    v.started_at,
    COUNT(t.transcript_id) as segment_count,
    COUNT(DISTINCT a.alert_id) as alert_count
FROM video_streams v
LEFT JOIN video_transcripts t ON v.video_id = t.video_id
LEFT JOIN video_alerts a ON v.video_id = a.video_id
WHERE v.status = 'live'
GROUP BY v.video_id, v.channel_name, v.title, v.url, v.started_at
ORDER BY v.started_at DESC;


-- View: Recent videos with transcript availability
CREATE OR REPLACE VIEW v_videos_with_transcripts AS
SELECT
    v.video_id,
    v.channel_name,
    v.title,
    v.status,
    v.started_at,
    v.ended_at,
    COUNT(t.transcript_id) as transcript_segments,
    COALESCE(SUM(LENGTH(t.text)), 0) as total_transcript_chars,
    COUNT(DISTINCT a.alert_id) as alerts_found,
    MAX(t.extracted_at) as transcript_last_updated
FROM video_streams v
LEFT JOIN video_transcripts t ON v.video_id = t.video_id
LEFT JOIN video_alerts a ON v.video_id = a.video_id
GROUP BY v.video_id
ORDER BY v.started_at DESC;

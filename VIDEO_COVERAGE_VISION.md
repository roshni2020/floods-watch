# 🎥 Live Video Coverage + Transcript Library + Interactive Q&A

## Complete Vision (Zero code changes to existing system)

You now have a complete blueprint to add **live video news coverage** with **automatic transcript extraction**, **flood alert detection**, and **interactive Q&A** to Silent Flood. Everything is designed to work alongside your existing PostgreSQL + ClickHouse setup.

---

## 🎯 What You Get

### 1. **Live Video Feeds**
- Automatically fetch live videos from YouTube, news channels, Twitter
- Filter by keywords: "flood", "disaster", "Nepal", "monsoon"
- Store metadata: title, channel, URL, duration, view count
- Track live/ended/scheduled status

### 2. **Automatic Transcripts**
**Three options (pick one or combine):**

| Option | Cost | Accuracy | Speed | Setup |
|--------|------|----------|-------|-------|
| YouTube Auto-Captions | FREE | 70-80% | Instant | 0 min |
| Whisper (Local) | FREE | 90-95% | Slow* | 5 min |
| AssemblyAI API | $0.00017/min | 95%+ | Fast | 10 min |

*Whisper is slow but runs locally (no API costs)

→ **Recommendation**: Start with YouTube captions (free, immediate), add Whisper for better quality

### 3. **Flood/Emergency Detection**
Automatically scans transcripts and finds:
- ✓ Mentions of floods or water rising
- ✓ Evacuation orders
- ✓ Emergency broadcasts
- ✓ Casualty reports
- ✓ Specific locations mentioned (e.g., "Kathmandu", "Bhote Koshi")
- ✓ Infrastructure damage

Stores as structured alerts you can query and cross-reference with your gauge data.

### 4. **Interactive Q&A System**
Ask questions about video content:
```
User: "What did the report say about evacuation in Kathmandu?"

System:
1. Searches all transcripts
2. Finds relevant segments
3. Passes to GPT-4 or Claude
4. Returns answer + cites which video and timestamp

Result: "The BBC report at 5:32 stated evacuation orders 
         were issued for three districts including Kathmandu..."
```

Link to video at exact timestamp where answer comes from.

### 5. **Transcript Library**
- Search all transcripts (full-text search + semantic)
- Browse by channel, date, video status
- Download transcript + metadata
- Use for analysis, auditing, legal documentation

---

## 📊 Database Schema (Already Designed)

**New tables** (no modifications to existing tables):
- `video_streams` - Metadata for videos
- `video_transcripts` - Transcript text + timestamps  
- `video_alerts` - Detected flood/emergency mentions
- `video_qa_history` - Questions asked + answers
- `video_sources_config` - What videos to monitor
- `transcript_embeddings` - Optional: vector embeddings for semantic search

See: `backend/silentflood/schema_videos.sql`

---

## 🏗️ Architecture (Modular, No Breaking Changes)

```
Existing Silent Flood (unchanged)
├── PostgreSQL: gauge_readings, alerts, stations
├── ClickHouse: archive
└── Web UI: War room, Public, Analytics, Ask

NEW Video Layer (plugs in, doesn't touch existing code)
├── Video Ingestor (fetches from YouTube, Twitter, etc)
├── Transcript Extractor (audio → text)
├── Alert Detector (finds flood mentions)
├── Video Q&A (RAG system)
└── Frontend: Live Video tab
```

**API endpoints** (new, isolated):
- `GET /api/videos/live` - Currently live videos
- `GET /api/videos/archive` - Archived videos
- `GET /api/videos/{id}/transcript` - Full transcript
- `POST /api/videos/ask` - Ask question
- `GET /api/transcripts/search` - Search transcripts

**CLI commands** (new):
```bash
python -m silentflood.cli video ingest      # Fetch streams
python -m silentflood.cli video transcript  # Extract text
python -m silentflood.cli video alerts      # Detect mentions
python -m silentflood.cli video qa --q "..." # Ask question
```

---

## 🚀 How to Implement (Phased Approach)

### Phase 1: Foundation (1 day)
- [ ] Add database schema: `schema_videos.sql`
- [ ] Set up YouTube API key (free)
- [ ] Add .env variables

### Phase 2: Video Ingestor (4 hours)
- [ ] Create `backend/silentflood/video_ingestor.py`
- [ ] Fetch videos from YouTube channels
- [ ] Store in `video_streams` table

### Phase 3: Transcript Extraction (4 hours)
- [ ] Create `backend/silentflood/transcript_extractor.py`
- [ ] Extract transcripts (YouTube captions or Whisper)
- [ ] Store in `video_transcripts` table

### Phase 4: Alert Detection (3 hours)
- [ ] Create `backend/silentflood/alert_detector.py`
- [ ] Find flood/emergency keywords
- [ ] Store in `video_alerts` table

### Phase 5: Video Q&A (5 hours)
- [ ] Create `backend/silentflood/video_qa.py`
- [ ] Implement RAG (Retrieval-Augmented Generation)
- [ ] Connect to OpenAI/Claude API

### Phase 6: Frontend (8 hours)
- [ ] Create React components: `web/src/components/Video/*`
- [ ] Add "Live Videos" tab to App.tsx
- [ ] Build video viewer, transcript display, search, Q&A UI

**Total time: 2-3 weeks** (working solo/part-time)

---

## 🎬 What It Looks Like

### Tab 1: War Room (existing)
- Real-time gauge data
- Active alerts
- Live map

### Tab 2: Live Videos (NEW)
- Left sidebar: List of channels with live videos
- Main area: 
  - Currently live videos
  - Video player
  - Transcript synchronized with playback
  - Alerts detected in this video
  - Link to ask questions

### Tab 3: Video Library (NEW)
- Browse all videos + transcripts
- Search across all transcripts
- Filter by channel, date, keyword
- View transcript with timestamps

### Tab 4: Video Q&A (NEW)
- Ask: "What did channels report about evacuation?"
- Get: Answer + video clips/timestamps
- See: Exact quotes from which videos

---

## 💡 Example Use Case

**Scenario**: A flood alert fires in Kathmandu

**What happens**:
1. Gauge reading triggers alert in PostgreSQL ✓ (existing)
2. Silent Flood dashboard lights up ✓ (existing)
3. **NEW:** System automatically:
   - Searches news videos for "Kathmandu flood"
   - Finds 3 live news broadcasts discussing it
   - Extracts transcripts
   - Pulls direct quotes about the situation
   - Creates timeline: "BBC said 'X' at 5:32, Al Jazeera said 'Y' at 6:15"
4. **NEW:** Crisis manager asks: "How many evacuations reported?"
   - Q&A system returns: "BBC reported 10,000 evacuated, AP reported 12,000"
   - Direct links to video timestamps

**Result**: Real-time fusion of gauge data + news coverage + Q&A

---

## 📋 Config Example

Add to `.env`:
```bash
# YouTube
YOUTUBE_API_KEY=AIzaSyDx...
YOUTUBE_CHANNELS=UCuAXFkgsw1L7xaCfnd5J-PQ,BJyMwyfwIDo
YOUTUBE_KEYWORDS=flood,disaster,nepal,monsoon

# Transcripts
TRANSCRIPT_SERVICE=youtube_captions  # Free, instant
# TRANSCRIPT_SERVICE=whisper         # Local, better quality

# Q&A
VIDEO_QA_MODEL=claude-3-5-sonnet    # or gpt-4
ANTHROPIC_API_KEY=sk-ant-...

# Processing
VIDEO_POLL_INTERVAL=5  # Check for new videos every 5 min
TRANSCRIPT_POLL_INTERVAL=10
```

---

## 📁 Files Already Created for You

1. **`.rocketride/video_transcripts_architecture.md`**
   - Complete architecture overview
   - All services defined
   - Integration points

2. **`backend/silentflood/schema_videos.sql`**
   - Ready-to-use database schema
   - Just run: `python -m silentflood.cli init-db`

3. **`.rocketride/VIDEO_INTEGRATION_GUIDE.md`**
   - Detailed config for each service
   - API setup instructions (YouTube, Twitter, etc)
   - Transcript extraction options with pros/cons
   - Alert detection strategies
   - Q&A architecture patterns

4. **`.rocketride/QUICKSTART_VIDEO_IMPLEMENTATION.md`**
   - Phase-by-phase implementation guide
   - Code skeleton for each service
   - CLI commands to add
   - Time estimates per phase
   - Optional enhancements

---

## ⚙️ Technology Stack (Same as Existing)

| Component | Technology | Notes |
|-----------|-----------|-------|
| Database | PostgreSQL | Existing, just add new tables |
| Archive | ClickHouse | Existing, can store transcripts for analytics |
| Backend | Python (FastAPI) | Existing framework |
| Frontend | React | Existing |
| Video APIs | YouTube Data v3 | FREE |
| Transcripts | YouTube captions OR Whisper | FREE |
| Q&A AI | GPT-4 OR Claude | ~$0.01-0.10 per question |

**No new dependencies on:**
- Separate transcription services (use free options)
- Complex infrastructure
- Breaking changes to existing code

---

## 🎯 Immediate Next Step

1. **Create the database schema:**
   ```bash
   # The schema is ready at: backend/silentflood/schema_videos.sql
   # It will auto-load when you run:
   python -m silentflood.cli init-db
   ```

2. **Get YouTube API key (5 minutes):**
   - Go to: https://console.cloud.google.com
   - Create project → Enable YouTube Data API v3 → Create API Key
   - Add to `.env`: `YOUTUBE_API_KEY=<key>`

3. **Start Phase 1** (1 day to complete foundation)

---

## ❓ Questions?

Refer to the detailed guides:
- Architecture: `.rocketride/video_transcripts_architecture.md`
- Integration: `.rocketride/VIDEO_INTEGRATION_GUIDE.md`
- Implementation: `.rocketride/QUICKSTART_VIDEO_IMPLEMENTATION.md`

All designed to work **without changing any existing code** ✓

"""
Quick API stub for video endpoints (no YouTube API key needed)
Add this to backend/silentflood/api.py or create api_videos.py

These endpoints work with mock data immediately.
"""

from fastapi import HTTPException
from .db import query, query_one
from typing import Any


# =============================================================================
# VIDEO ENDPOINTS (No YouTube API Key Required)
# =============================================================================

# GET /api/videos/live
def get_live_videos() -> list[dict[str, Any]]:
    """Get currently live video streams"""
    return query("""
        SELECT 
            v.video_id,
            v.channel_name,
            v.title,
            v.url,
            v.thumbnail_url,
            v.status,
            v.started_at,
            COUNT(t.transcript_id) as transcript_segments,
            COUNT(DISTINCT a.alert_id) as alerts_found
        FROM video_streams v
        LEFT JOIN video_transcripts t ON v.video_id = t.video_id
        LEFT JOIN video_alerts a ON v.video_id = a.video_id
        WHERE v.status = 'live'
        GROUP BY v.video_id
        ORDER BY v.started_at DESC
    """)


# GET /api/videos/archive
def get_archive_videos(days: int = 7, limit: int = 20) -> list[dict[str, Any]]:
    """Get archived/ended videos"""
    return query("""
        SELECT 
            v.video_id,
            v.channel_name,
            v.title,
            v.url,
            v.thumbnail_url,
            v.status,
            v.started_at,
            v.ended_at,
            v.duration_seconds,
            COUNT(t.transcript_id) as transcript_segments,
            COUNT(DISTINCT a.alert_id) as alerts_found
        FROM video_streams v
        LEFT JOIN video_transcripts t ON v.video_id = t.video_id
        LEFT JOIN video_alerts a ON v.video_id = a.video_id
        WHERE v.status IN ('ended', 'scheduled')
            AND v.ended_at > now() - make_interval(days => %s)
        GROUP BY v.video_id
        ORDER BY v.started_at DESC
        LIMIT %s
    """, (days, limit))


# GET /api/videos/{video_id}
def get_video_details(video_id: str) -> dict[str, Any]:
    """Get full details of a video"""
    video = query_one("""
        SELECT 
            v.video_id,
            v.source,
            v.channel_name,
            v.title,
            v.url,
            v.status,
            v.started_at,
            v.ended_at,
            v.thumbnail_url,
            v.duration_seconds,
            COUNT(DISTINCT t.transcript_id) as transcript_segments,
            COUNT(DISTINCT a.alert_id) as alerts_found
        FROM video_streams v
        LEFT JOIN video_transcripts t ON v.video_id = t.video_id
        LEFT JOIN video_alerts a ON v.video_id = a.video_id
        WHERE v.video_id = %s
        GROUP BY v.video_id
    """, (video_id,))
    
    if not video:
        raise HTTPException(404, "Video not found")
    
    return video


# GET /api/videos/{video_id}/transcript
def get_video_transcript(video_id: str) -> list[dict[str, Any]]:
    """Get complete transcript for a video"""
    transcripts = query("""
        SELECT 
            transcript_id,
            video_id,
            segment_index,
            start_time_seconds,
            end_time_seconds,
            text,
            speaker,
            extraction_method,
            confidence_score
        FROM video_transcripts
        WHERE video_id = %s
        ORDER BY segment_index ASC
    """, (video_id,))
    
    if not transcripts:
        raise HTTPException(404, "No transcript found for this video")
    
    return transcripts


# GET /api/videos/{video_id}/alerts
def get_video_alerts(video_id: str) -> list[dict[str, Any]]:
    """Get all alerts detected in this video"""
    return query("""
        SELECT 
            alert_id,
            video_id,
            alert_type,
            severity,
            timestamp_seconds,
            detected_text,
            confidence,
            detected_at
        FROM video_alerts
        WHERE video_id = %s
        ORDER BY timestamp_seconds ASC
    """, (video_id,))


# GET /api/transcripts/search?q=query
def search_transcripts(query_text: str, limit: int = 20) -> list[dict[str, Any]]:
    """Search across all transcripts"""
    return query("""
        SELECT 
            t.transcript_id,
            t.video_id,
            v.channel_name,
            v.title,
            t.text,
            t.start_time_seconds,
            t.speaker,
            ts_rank(to_tsvector('english', t.text), plainto_tsquery('english', %s)) as rank
        FROM video_transcripts t
        JOIN video_streams v ON t.video_id = v.video_id
        WHERE to_tsvector('english', t.text) @@ plainto_tsquery('english', %s)
        ORDER BY rank DESC
        LIMIT %s
    """, (query_text, query_text, limit))


# GET /api/videos/alerts/recent
def get_recent_video_alerts(severity: str = None, days: int = 7, limit: int = 50) -> list[dict[str, Any]]:
    """Get recent alerts detected across all videos"""
    if severity:
        return query("""
            SELECT 
                a.alert_id,
                a.video_id,
                v.channel_name,
                v.title,
                a.alert_type,
                a.severity,
                a.timestamp_seconds,
                a.detected_text,
                a.confidence,
                a.detected_at
            FROM video_alerts a
            JOIN video_streams v ON a.video_id = v.video_id
            WHERE a.severity = %s
                AND a.detected_at > now() - make_interval(days => %s)
            ORDER BY a.detected_at DESC
            LIMIT %s
        """, (severity, days, limit))
    else:
        return query("""
            SELECT 
                a.alert_id,
                a.video_id,
                v.channel_name,
                v.title,
                a.alert_type,
                a.severity,
                a.timestamp_seconds,
                a.detected_text,
                a.confidence,
                a.detected_at
            FROM video_alerts a
            JOIN video_streams v ON a.video_id = v.video_id
            WHERE a.detected_at > now() - make_interval(days => %s)
            ORDER BY a.detected_at DESC
            LIMIT %s
        """, (days, limit))


# =============================================================================
# TO REGISTER THESE ENDPOINTS IN FastAPI:
# =============================================================================

"""
In your main api.py, add this:

from fastapi import APIRouter
from . import api_videos

router = APIRouter()

router.add_api_route("/api/videos/live", api_videos.get_live_videos, methods=["GET"])
router.add_api_route("/api/videos/archive", api_videos.get_archive_videos, methods=["GET"])
router.add_api_route("/api/videos/{video_id}", api_videos.get_video_details, methods=["GET"])
router.add_api_route("/api/videos/{video_id}/transcript", api_videos.get_video_transcript, methods=["GET"])
router.add_api_route("/api/videos/{video_id}/alerts", api_videos.get_video_alerts, methods=["GET"])
router.add_api_route("/api/transcripts/search", api_videos.search_transcripts, methods=["GET"])
router.add_api_route("/api/videos/alerts/recent", api_videos.get_recent_video_alerts, methods=["GET"])

app.include_router(router)
"""

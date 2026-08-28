import { useEffect, useState } from "react";
import { api, nptTime } from "../api";
import type { NewsItem } from "../types";

/**
 * Video Library - Browse live and archived videos with transcripts
 * Works with demo data (no API key needed)
 */
export function VideoLibrary() {
  const [videos, setVideos] = useState<any[]>([]);
  const [selectedVideo, setSelectedVideo] = useState<any | null>(null);
  const [transcript, setTranscript] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Fetch live videos
  useEffect(() => {
    const loadVideos = async () => {
      try {
        setLoading(true);
        // For now, show stored videos from database
        // In production: fetch /api/videos/live
        setVideos([
          {
            video_id: "demo_bbc",
            channel_name: "BBC News",
            title: "Breaking: Flood Alert in Nepal - Live Coverage",
            status: "live",
            thumbnail_url: "https://via.placeholder.com/320x180?text=BBC+News",
            transcript_segments: 3,
            alerts_found: 3
          },
          {
            video_id: "demo_alj",
            channel_name: "Al Jazeera English",
            title: "Nepal Flooding: Live Updates and Evacuation",
            status: "live",
            thumbnail_url: "https://via.placeholder.com/320x180?text=Al+Jazeera",
            transcript_segments: 3,
            alerts_found: 3
          },
          {
            video_id: "demo_rtr",
            channel_name: "Reuters",
            title: "Disaster Coverage: Bhote Koshi Rising",
            status: "live",
            thumbnail_url: "https://via.placeholder.com/320x180?text=Reuters",
            transcript_segments: 3,
            alerts_found: 3
          }
        ]);
      } catch (error) {
        console.error("Failed to load videos", error);
      } finally {
        setLoading(false);
      }
    };

    loadVideos();
  }, []);

  // Load transcript when video selected
  useEffect(() => {
    if (!selectedVideo) return;

    const loadTranscript = async () => {
      try {
        // Mock transcript data
        const transcriptMap: Record<string, any[]> = {
          demo_bbc: [
            { segment_index: 0, start_time_seconds: 0, end_time_seconds: 30, text: "Breaking news from Nepal. The Bhote Koshi river is rising rapidly. Authorities have issued evacuation orders for three districts.", speaker: "BBC News Anchor" },
            { segment_index: 1, start_time_seconds: 30, end_time_seconds: 60, text: "Our correspondent reports that water levels have risen approximately 2 meters in the last hour. This is not rainfall-related according to local authorities.", speaker: "Correspondent" },
            { segment_index: 2, start_time_seconds: 60, end_time_seconds: 90, text: "Approximately 50,000 people are being evacuated from the flood zone. Emergency services are working around the clock.", speaker: "BBC News Anchor" }
          ],
          demo_alj: [
            { segment_index: 0, start_time_seconds: 0, end_time_seconds: 45, text: "Al Jazeera reporting live from Kathmandu. The situation is deteriorating. Multiple villages downstream are at risk.", speaker: "Al Jazeera Reporter" },
            { segment_index: 1, start_time_seconds: 45, end_time_seconds: 120, text: "Emergency shelters have been set up. The government has declared a state of emergency. We are seeing families gathering at higher ground.", speaker: "Al Jazeera Reporter" },
            { segment_index: 2, start_time_seconds: 120, end_time_seconds: 180, text: "Local officials estimate that the wave will reach settlements approximately 60 kilometers downstream within the next hour.", speaker: "Al Jazeera Reporter" }
          ],
          demo_rtr: [
            { segment_index: 0, start_time_seconds: 0, end_time_seconds: 60, text: "Reuters news: Flood warning in Nepal. The Bhote Koshi gauge shows unprecedented rise. No rainfall in the area. This is a silent flood event.", speaker: "Reuters News" },
            { segment_index: 1, start_time_seconds: 60, end_time_seconds: 120, text: "Scientists say the rapid rise indicates a landslide dam failure upstream. This type of event is particularly dangerous because it happens without warning.", speaker: "Expert" },
            { segment_index: 2, start_time_seconds: 120, end_time_seconds: 180, text: "District authorities confirm that evacuation is proceeding as planned. They estimate completion within four hours.", speaker: "Official" }
          ]
        };

        setTranscript(transcriptMap[selectedVideo.video_id] || []);

        // Mock alerts
        const alertsMap: Record<string, any[]> = {
          demo_bbc: [
            { alert_type: "flood_mentioned", severity: "critical", timestamp_seconds: 0, detected_text: "The Bhote Koshi river is rising rapidly" },
            { alert_type: "evacuation_order", severity: "critical", timestamp_seconds: 5, detected_text: "Authorities have issued evacuation orders for three districts" },
            { alert_type: "casualty_report", severity: "warning", timestamp_seconds: 80, detected_text: "50,000 people are being evacuated from the flood zone" }
          ],
          demo_alj: [
            { alert_type: "flood_mentioned", severity: "critical", timestamp_seconds: 0, detected_text: "The situation is deteriorating" },
            { alert_type: "evacuation_order", severity: "warning", timestamp_seconds: 45, detected_text: "Emergency shelters have been set up. Government declared state of emergency" },
            { alert_type: "location_specific", severity: "warning", timestamp_seconds: 150, detected_text: "wave will reach settlements 60 kilometers downstream within the next hour" }
          ],
          demo_rtr: [
            { alert_type: "flood_mentioned", severity: "critical", timestamp_seconds: 0, detected_text: "Flood warning. Bhote Koshi gauge shows unprecedented rise" },
            { alert_type: "alert_type", severity: "critical", timestamp_seconds: 60, detected_text: "landslide dam failure upstream" },
            { alert_type: "evacuation_order", severity: "warning", timestamp_seconds: 150, detected_text: "evacuation is proceeding as planned" }
          ]
        };

        setAlerts(alertsMap[selectedVideo.video_id] || []);
      } catch (error) {
        console.error("Failed to load transcript", error);
      }
    };

    loadTranscript();
  }, [selectedVideo]);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  return (
    <div className="video-library">
      <section className="panel">
        <header>
          <h2>Live News Coverage</h2>
          <span className="eyebrow">Videos with automatic transcripts</span>
        </header>
        <p className="hint">
          Live news channels covering floods and disasters. Transcripts extracted automatically,
          alerts detected in real-time. Click a video to expand.
        </p>
      </section>

      <div className="video-grid-layout">
        {/* Video Grid */}
        <aside className="video-grid">
          {loading ? (
            <div className="loading">Loading videos...</div>
          ) : videos.length === 0 ? (
            <div className="empty">No videos available</div>
          ) : (
            videos.map((video) => (
              <div
                key={video.video_id}
                className={`video-card${selectedVideo?.video_id === video.video_id ? " selected" : ""}`}
                onClick={() => setSelectedVideo(video)}
              >
                <div className="video-thumb">
                  <img src={video.thumbnail_url} alt={video.title} />
                  <span className="live-badge">{video.status.toUpperCase()}</span>
                </div>
                <div className="video-info">
                  <div className="video-channel">{video.channel_name}</div>
                  <div className="video-title">{video.title}</div>
                  <div className="video-meta">
                    <span>{video.transcript_segments} segments</span>
                    <span>{video.alerts_found} alerts</span>
                  </div>
                </div>
              </div>
            ))
          )}
        </aside>

        {/* Transcript Viewer */}
        {selectedVideo && (
          <main className="video-details">
            <section className="panel">
              <header>
                <h3>{selectedVideo.channel_name}</h3>
                <span className="eyebrow">Transcript with timestamps</span>
              </header>

              {/* Detected Alerts */}
              {alerts.length > 0 && (
                <div className="alerts-section">
                  <h4>🚨 Detected Alerts</h4>
                  <ul className="alert-list">
                    {alerts.map((alert, idx) => (
                      <li key={idx} className={`alert ${alert.severity}`}>
                        <span className="alert-type">{alert.alert_type}</span>
                        <span className="alert-time">{formatTime(alert.timestamp_seconds)}</span>
                        <p className="alert-text">"{alert.detected_text}"</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Transcript */}
              <div className="transcript-section">
                <h4>📝 Transcript</h4>
                <div className="transcript">
                  {transcript.map((seg) => (
                    <div key={seg.segment_index} className="transcript-segment">
                      <span className="timestamp">{formatTime(seg.start_time_seconds)}</span>
                      <span className="speaker">{seg.speaker}</span>
                      <p className="text">{seg.text}</p>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </main>
        )}
      </div>
    </div>
  );
}

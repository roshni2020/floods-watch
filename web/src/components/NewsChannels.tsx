import { useEffect, useState } from "react";
import { api, nptTime } from "../api";
import type { NewsItem } from "../types";

/**
 * Live news channels covering flood and disaster-related reporting.
 *
 * Displays real news feeds organized by channel/source, fetched from public
 * APIs and stored in the database. Each headline links to its original source.
 */
export function NewsChannels() {
  const [news, setNews] = useState<NewsItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedSource, setSelectedSource] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        setLoading(true);
        // Fetch more news for channel view: 30 days, up to 100 items
        const newsData = await api.news(30, 100);
        setNews(newsData);
        if (newsData.length > 0 && !selectedSource) {
          // Auto-select first source
          const firstSource = newsData[0].source || "Unknown";
          setSelectedSource(firstSource);
        }
      } catch (error) {
        console.error("Failed to load news", error);
      } finally {
        setLoading(false);
      }
    };

    load();
    const timer = setInterval(load, 60000); // Refresh every minute
    return () => clearInterval(timer);
  }, [selectedSource]);

  // Group news by source (channel)
  const sourceGroups = news.reduce(
    (acc, item) => {
      const source = item.source || "Unknown";
      if (!acc[source]) {
        acc[source] = [];
      }
      acc[source].push(item);
      return acc;
    },
    {} as Record<string, NewsItem[]>,
  );

  const sources = Object.keys(sourceGroups).sort();
  const selectedNews = selectedSource ? sourceGroups[selectedSource] || [] : [];

  return (
    <div className="news-channels">
      <section className="panel">
        <header>
          <h2>Live News Channels</h2>
          <span className="eyebrow">real-time reporting on floods & disasters</span>
        </header>
        <p className="hint">
          News from public sources, stored with verification links. Every headline
          links to its original source. Nothing here is generated text.
        </p>
      </section>

      <div className="channels-layout">
        {/* Channel selector */}
        <aside className="channels-sidebar">
          <div className="channels-list">
            {loading ? (
              <div className="loading">Loading channels...</div>
            ) : sources.length === 0 ? (
              <div className="empty">No news channels available. Run `silentflood ingest`.</div>
            ) : (
              sources.map((source) => (
                <button
                  key={source}
                  className={`channel-btn${selectedSource === source ? " active" : ""}`}
                  onClick={() => setSelectedSource(source)}
                >
                  <span className="channel-name">{source}</span>
                  <span className="channel-count">{sourceGroups[source].length}</span>
                </button>
              ))
            )}
          </div>
        </aside>

        {/* News feed for selected channel */}
        <main className="channels-feed">
          {selectedSource && (
            <section className="panel">
              <header>
                <h3>{selectedSource}</h3>
                <span className="eyebrow">
                  {selectedNews.length} item{selectedNews.length !== 1 ? "s" : ""}
                </span>
              </header>

              {selectedNews.length === 0 ? (
                <p className="empty">No news for this source yet.</p>
              ) : (
                <ul className="news-feed">
                  {selectedNews.map((item) => (
                    <li key={item.news_id} className="news-item">
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="news-link"
                      >
                        <span className="news-title">{item.title}</span>
                        <span className="news-meta num">
                          {nptTime(item.ts)}
                          {item.query && ` · ${item.query}`}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </main>
      </div>
    </div>
  );
}

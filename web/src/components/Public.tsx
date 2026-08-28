import { useEffect, useState } from "react";
import { api, nptTime } from "../api";
import type { Helpline, NewsItem, PublicRisk } from "../types";

/**
 * The page for a person, not an operator.
 *
 * Everything else in this app speaks in metres per hour and five-minute
 * buckets. Someone who lives beside the Bhote Koshi needs three things and no
 * others: am I in the path, how long have I got, and who do I call. Anything
 * beyond that is noise to them, and noise in a warning is what makes people
 * stop reading warnings.
 *
 * Two rules hold this screen together. Every phone number is a stored row with
 * a verification flag that is shown whether or not it is flattering. Every
 * headline is a stored row with the URL it came from. Nothing on this page is
 * generated text.
 */
export function Public() {
  const [risk, setRisk] = useState<PublicRisk[]>([]);
  const [helplines, setHelplines] = useState<Helpline[]>([]);
  const [news, setNews] = useState<NewsItem[]>([]);
  const [peopleAtRisk, setPeopleAtRisk] = useState(0);

  useEffect(() => {
    const load = () => {
      api
        .public()
        .then((d) => {
          setRisk(d.at_risk);
          setHelplines(d.helplines);
          setPeopleAtRisk(d.people_at_risk);
        })
        .catch(() => undefined);
      api.news(7, 12).then(setNews).catch(() => undefined);
    };
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, []);

  const inPath = risk.filter((r) => r.minutes_remaining > 0);
  const unverified = helplines.filter((h) => !h.verified).length;

  return (
    <div className="public">
      <section className="panel">
        {inPath.length > 0 ? (
          <>
            <h2 className="public-head danger">
              Water is coming down the {inPath[0].river}
            </h2>
            <p className="public-sub">
              {inPath.length} place{inPath.length > 1 ? "s" : ""} in its path.{" "}
              {peopleAtRisk.toLocaleString()} people. The nearest has{" "}
              <b>{inPath[0].minutes_remaining} minutes</b>.
            </p>
          </>
        ) : (
          <>
            <h2 className="public-head calm">No flood warning right now</h2>
            <p className="public-sub">
              Every gauge is steady, or rising only as much as the rain over it
              explains. This page updates on its own.
            </p>
          </>
        )}
      </section>

      {inPath.length > 0 && (
        <section className="panel">
          <header>
            <h3>Places in the path</h3>
            <span className="eyebrow">soonest first</span>
          </header>
          <div className="risk-list">
            {inPath.map((row) => (
              <div
                key={`${row.settlement}-${row.warned_by_gauge}`}
                className={`risk${row.minutes_remaining <= 20 ? " urgent" : ""}`}
              >
                <div className="risk-top">
                  <span className="risk-name">{row.settlement}</span>
                  <span className="num risk-min">{row.minutes_remaining} min</span>
                </div>
                <p className="risk-advice">{row.advice}</p>
                <p className="risk-meta num">
                  {row.river} · {row.km_below_gauge} km below {row.warned_by_gauge}
                  {row.population > 0 && ` · ${row.population.toLocaleString()} people`}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="panel">
        <header>
          <h3>Who to call</h3>
          <span className="eyebrow">emergency contacts</span>
        </header>

        {unverified > 0 && (
          <div className="warn">
            <b>{unverified} of these numbers have not been confirmed by anyone on
            this project.</b> They are seeded from public knowledge and may be
            wrong or out of date. Check them against the authority&rsquo;s own
            current published material before relying on this page, then set{" "}
            <code>verified=true</code> in <code>data/helplines.csv</code>. A wrong
            number in a flood warning is worse than no number.
          </div>
        )}

        <div className="lines">
          {helplines.map((line) => (
            <a
              key={line.helpline_id}
              className={`line${line.verified ? " ok" : " unverified"}`}
              href={`tel:${line.number}`}
            >
              <span className="line-num num">{line.number}</span>
              <span className="line-name">{line.name}</span>
              <span className="line-org">{line.organisation}</span>
              {!line.verified && <span className="chip watch">◆ unconfirmed</span>}
            </a>
          ))}
        </div>
      </section>

      <section className="panel">
        <header>
          <h3>What is being reported</h3>
          <span className="eyebrow">last 7 days</span>
        </header>
        <p className="hint">
          Headlines as published, each linking to its source. Nothing on this list
          is written or summarised by a model.
        </p>
        {news.length === 0 ? (
          <p className="empty">No stored reporting — run `silentflood ingest`.</p>
        ) : (
          <ul className="news">
            {news.map((item) => (
              <li key={item.news_id}>
                <a href={item.url} target="_blank" rel="noreferrer">
                  {item.title}
                </a>
                <span className="news-meta num">
                  {item.source || "unknown source"} · {nptTime(item.ts)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

import React, { useEffect, useState } from "react";
import { requestJson } from "../utils/api";
import Button from "./ui/Button";
import Alert from "./ui/Alert";
import { Field } from "./ui/Field";

export default function CookieEditor() {
  const [cookies, setCookies] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const fetchCookies = async ({ announce = false } = {}) => {
    setError("");
    if (announce) setMessage("");
    try {
      const data = await requestJson("/api/cookies", {}, "Failed to fetch existing cookies");
      setCookies(data.cookies || "");
      if (announce) setMessage("Cookies reloaded from cookies.txt.");
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    fetchCookies();
  }, []);

  const handleSave = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    setMessage("");

    try {
      await requestJson("/api/cookies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cookies }),
      }, "Failed to save cookies");

      setMessage("Cookies saved. New downloads will use this cookies.txt file.");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="narrow-page wide">
      <section className="panel feature-panel">
        <div className="section-heading">
          <div>
            <h2 className="page-title">Authentication cookies</h2>
            <p>Paste TikTok cookies in Netscape format when downloads hit rate limits or restricted media.</p>
          </div>
        </div>

        <form onSubmit={handleSave} className="stacked-form">
          <Field
            id="cookies-text"
            label="cookies.txt"
            hint="Include comment lines from the exported file."
          >
            <textarea
              className="cookies-textarea"
              placeholder={"# Netscape HTTP Cookie File\n.tiktok.com\tTRUE\t/\tTRUE\t1716503990\tsessionid\txyz123abc..."}
              value={cookies}
              onChange={(e) => setCookies(e.target.value)}
              disabled={loading}
            />
          </Field>

          <div className="form-actions">
            <Button variant="filled" type="submit" icon="save" loading={loading} disabled={loading}>
              {loading ? "Saving..." : "Save cookies"}
            </Button>
            <Button variant="outlined" icon="refresh" onClick={() => fetchCookies({ announce: true })} disabled={loading}>
              Reload
            </Button>
          </div>
        </form>

        {message ? <Alert tone="success">{message}</Alert> : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
      </section>

      <section className="panel compact-panel">
        <h3>Export checklist</h3>
        <ol className="instruction-list">
          <li>Use a browser extension that exports cookies locally in Netscape format.</li>
          <li>Open TikTok while logged in before exporting cookies for tiktok.com.</li>
          <li>Paste the full exported file here, including comment lines.</li>
          <li>Save, then queue or retry the affected download.</li>
        </ol>
      </section>
    </div>
  );
}

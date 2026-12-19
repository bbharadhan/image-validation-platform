
import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { Upload, CheckCircle2, XCircle, Image as ImageIcon } from "lucide-react";
import "./App.css";

const API = import.meta.env.VITE_API_URL || "http://localhost:5000/api";
const ALLOWED = new Set(["jpg", "jpeg", "png", "heic", "heif"]);

function getExtension(name) {
  return name.split(".").pop()?.toLowerCase() || "";
}

function localResult(file, status, reasons = []) {
  return {
    key: crypto.randomUUID(),
    filename: file.name,
    status,
    reasons,
    previewUrl: file.type.startsWith("image/")
      ? URL.createObjectURL(file)
      : null,
  };
}

export default function App() {
  const [accepted, setAccepted] = useState([]);
  const [rejected, setRejected] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const inputRef = useRef(null);

  useEffect(() => {
    axios.get(`${API}/images`)
      .then(({ data }) => {
        const results = data.results.map((item) => ({
          ...item,
          key: item.id,
          filename: item.originalName,
          reasons: item.rejectionReasons,
          previewUrl: item.previewUrl
            ? `${API.replace("/api", "")}${item.previewUrl}`
            : null,
        }));

        setAccepted(results.filter((item) => item.status === "ACCEPTED"));
        setRejected(results.filter((item) => item.status === "REJECTED"));
      })
      .catch(() => setMessage("Could not load previously uploaded images."));
  }, []);

  async function handleFiles(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";

    if (!files.length) return;

    setMessage("");

    const valid = [];
    const invalid = [];

    for (const file of files) {
      if (!ALLOWED.has(getExtension(file.name))) {
        invalid.push(
          localResult(file, "REJECTED", [
            "Unsupported format. Only JPEG, PNG, and HEIC are allowed.",
          ])
        );
      } else if (file.size > 10 * 1024 * 1024) {
        invalid.push(
          localResult(file, "REJECTED", [
            "File exceeds the 10 MB upload limit.",
          ])
        );
      } else {
        valid.push(file);
      }
    }

    setRejected((prev) => [...invalid, ...prev]);

    if (!valid.length) return;

    setBusy(true);

    try {
      const formData = new FormData();
      valid.forEach((file) => formData.append("images", file));

      const { data } = await axios.post(`${API}/images`, formData);

      const results = data.results.map((item, index) => ({
        ...item,
        key: item.id || crypto.randomUUID(),
        previewUrl: item.previewUrl
          ? `${API.replace("/api", "")}${item.previewUrl}`
          : valid[index]?.type.startsWith("image/")
            ? URL.createObjectURL(valid[index])
            : null,
      }));

      setAccepted((prev) => [
        ...results.filter((item) => item.status === "ACCEPTED"),
        ...prev,
      ]);

      setRejected((prev) => [
        ...results.filter((item) => item.status === "REJECTED"),
        ...prev,
      ]);

      const passed = results.filter((item) => item.status === "ACCEPTED").length;
      const failed = results.length - passed;

      setMessage(`${passed} accepted, ${failed} rejected by server validation.`);
    } catch (error) {
      const reason = error.response?.data?.error || error.message || "Upload failed. Please try again.";

      setRejected((prev) => [
        ...valid.map((file) => localResult(file, "REJECTED", [reason])),
        ...prev,
      ]);

      setMessage("The server could not complete the upload.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteImage(item, section) {
    if (item.id) {
      try {
        await axios.delete(`${API}/images/${item.id}`);
      } catch {
        setMessage("Could not delete the saved image.");
        return;
      }
    }

    if (item.previewUrl?.startsWith("blob:")) {
      URL.revokeObjectURL(item.previewUrl);
    }

    if (section === "accepted") {
      setAccepted((prev) => prev.filter((image) => image.key !== item.key));
    } else {
      setRejected((prev) => prev.filter((image) => image.key !== item.key));
    }
  }

  function Section({ title, items, type }) {
    const good = type === "accepted";

    return (
      <section className="panel">
        <div className="section-heading">
          <h2>
            {good ? <CheckCircle2 /> : <XCircle />}
            {title}
          </h2>
          <span className={`count ${good ? "good" : "bad"}`}>
            {items.length}
          </span>
        </div>

        {items.length === 0 ? (
          <div className="empty">
            <ImageIcon size={28} />
            <p>No {title.toLowerCase()} images yet</p>
          </div>
        ) : (
          <div className="image-grid">
            {items.map((item) => (
              <article className="image-card" key={item.key}>
                {item.previewUrl ? (
                  <img
                    src={item.previewUrl}
                    alt={item.filename}
                    className="preview"
                  />
                ) : (
                  <div className="no-preview">
                    <ImageIcon size={32} />
                    <span>Preview unavailable</span>
                  </div>
                )}

                <div className="image-info">
                  <strong title={item.filename}>{item.filename}</strong>
                  <span className={`status ${good ? "good" : "bad"}`}>
                    {item.status}
                  </span>

                  {item.width && item.height && (
                    <small>{item.width} × {item.height} px</small>
                  )}

                  {item.reasons?.length > 0 && (
                    <ul className="reasons">
                      {item.reasons.map((reason, index) => (
                        <li key={`${item.key}-${index}`}>{reason}</li>
                      ))}
                    </ul>
                  )}

                  <button
                    className="remove-button"
                    onClick={() => deleteImage(item, type)}
                  >
                    Remove
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    );
  }

  return (
    <main className="app">
      <header className="topbar">
        <div className="brand-icon"><ImageIcon /></div>
        <div>
          <h1>Image Validation</h1>
          <p>Upload, validate, and review your images</p>
        </div>
      </header>

      <section className="upload-panel">
        <div className="upload-icon"><Upload size={28} /></div>
        <h2>Upload your images</h2>
        <p>Choose multiple JPEG, PNG, or HEIC images at once.</p>
        <p className="hint">Maximum 10 images per batch · 10 MB per image</p>

        <input
          ref={inputRef}
          type="file"
          accept=".jpg,.jpeg,.png,.heic,.heif"
          multiple
          hidden
          onChange={handleFiles}
        />

        <button
          className="primary-button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          <Upload size={18} />
          {busy ? "Validating images..." : "Choose images"}
        </button>

        {busy && <p role="status">Uploading and validating your images…</p>}
        {message && <p className="feedback" role="status">{message}</p>}
      </section>

      <div className="summary">
        <div><CheckCircle2 /><span>Accepted</span><strong>{accepted.length}</strong></div>
        <div><XCircle /><span>Rejected</span><strong>{rejected.length}</strong></div>
      </div>

      <Section title="Accepted Images" items={accepted} type="accepted" />
      <Section title="Rejected Images" items={rejected} type="rejected" />

      <footer>Image Validation Platform · React + Express</footer>
    </main>
  );
}
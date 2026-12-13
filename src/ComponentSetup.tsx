import { useEffect, useState } from "react";
import { errorMessage, native } from "./services/native";
import type { ToolProgress } from "./types";

function describe({ repository, stage, received, total }: ToolProgress) {
  const label = {
    download: `Téléchargement · ${Math.floor((100 * received) / total)} %`,
    verify: "Vérification",
    extract: "Extraction",
    ready: "Prêt",
  };
  return `${repository} · ${label[stage]}`;
}

export function ComponentSetup() {
  const [missing, setMissing] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    native.tools().then(
      (tools) => setMissing(tools.some((tool) => !tool.ready)),
      (e) => setError(errorMessage(e)),
    );
  }, []);

  async function install() {
    setError("");
    setProgress("Préparation…");
    let unsubscribe;
    try {
      unsubscribe = await native.subscribeTools((p) =>
        setProgress(describe(p)),
      );
      const tools = await native.installTools();
      const failed = tools.find((tool) => !tool.ready);
      if (failed) throw new Error(failed.detail);
      setMissing(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      unsubscribe?.();
      setProgress("");
    }
  }

  if (!missing && !error && !progress) return null;
  return (
    <section className="component-setup" aria-labelledby="setup-title">
      <h2 id="setup-title">Préparer la lecture et les imports</h2>
      <p>
        FFmpeg et ffprobe servent à lire vos titres. yt-dlp et Deno servent aux
        imports. Impulsion téléchargera les outils manquants depuis Gyan.dev et
        GitHub (jusqu’à 182 Mo) et vérifiera leur empreinte SHA-256.
      </p>
      {error && (
        <p className="warn" role="alert">
          {error}
        </p>
      )}
      {progress ? (
        <div className="tools">
          <span role="status">{progress}</span>
          <button
            onClick={() =>
              native
                .cancelToolsInstall()
                .catch((e) => setError(errorMessage(e)))
            }
          >
            Annuler
          </button>
        </div>
      ) : (
        <button className="primary" onClick={install}>
          Télécharger et installer les composants
        </button>
      )}
    </section>
  );
}

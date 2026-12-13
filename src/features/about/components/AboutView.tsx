import { appIcon, appName } from "@/utils/appBrand";
import { uiText } from "@/utils/uiLocale";
import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";

const GITHUB_URL = "https://github.com/Dimillian/CodexMonitor";
const TWITTER_URL = "https://x.com/dimillian";

export function AboutView() {
  const [version, setVersion] = useState<string | null>(null);

  const handleOpenGitHub = () => {
    void openUrl(GITHUB_URL);
  };

  const handleOpenTwitter = () => {
    void openUrl(TWITTER_URL);
  };

  useEffect(() => {
    let active = true;
    const fetchVersion = async () => {
      try {
        const value = await getVersion();
        if (active) {
          setVersion(value);
        }
      } catch {
        if (active) {
          setVersion(null);
        }
      }
    };

    void fetchVersion();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="about">
      <div className="about-card">
        <div className="about-header">
          <img
            className="about-icon"
            src={appIcon}
            alt={`${appName} icon`}
          />
          <div className="about-title">{appName}</div>
        </div>
        <div className="about-version">
          {version ? uiText(`Version ${version}`, `版本 ${version}`) : uiText("Version —", "版本 —")}
        </div>
        <div className="about-tagline">
          {uiText("Monitor the situation of your Codex agents", "在一个地方查看 Codex 智能体的工作进度")}
        </div>
        <div className="about-divider" />
        <div className="about-links">
          <button
            type="button"
            className="about-link"
            onClick={handleOpenGitHub}
          >
            GitHub
          </button>
          <span className="about-link-sep">|</span>
          <button
            type="button"
            className="about-link"
            onClick={handleOpenTwitter}
          >
            Twitter
          </button>
        </div>
        <div className="about-footer">{uiText("Made with ♥ by Codex & Dimillian", "由 Codex 与 Dimillian 制作 ♥")}</div>
      </div>
    </div>
  );
}

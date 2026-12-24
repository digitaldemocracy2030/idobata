import { ExternalLink } from "lucide-react";
import React from "react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../../contexts/AuthContext";

/** いどばたの更新履歴（GitHub のリリースノートの一覧） */
const RELEASES_URL = "https://github.com/digitaldemocracy2030/idobata/releases";

const Sidebar: React.FC = () => {
  const { user } = useAuth();
  const links = [
    { to: "/", label: "ダッシュボード", exact: true },
    { to: "/themes", label: "テーマ管理", exact: false },
    { to: "/siteConfig/edit", label: "サイト設定", exact: true },
    { to: "/systemConfig/edit", label: "システム設定", exact: true },
    // ユーザーの一覧・追加・編集・削除は API 側でも admin に限られるため、admin にだけ表示する。
    // 追加・編集画面（/users/new・/users/:id/edit）でも選択中に見えるよう、前方一致にする
    ...(user?.role === "admin"
      ? [{ to: "/users", label: "ユーザー管理", exact: false }]
      : []),
  ];

  return (
    <aside className="w-64 bg-background shadow-sm h-full">
      <nav className="mt-5 px-2">
        <ul>
          {links.map((link) => (
            <li key={link.to} className="mb-2">
              <NavLink
                to={link.to}
                end={link.exact}
                className={({ isActive }) =>
                  `block px-4 py-2 rounded-md ${
                    isActive
                      ? "bg-primary/20 text-primary"
                      : "text-foreground hover:bg-muted"
                  }`
                }
              >
                {link.label}
              </NavLink>
            </li>
          ))}
          <li className="mb-2">
            <a
              href={RELEASES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 px-4 py-2 rounded-md text-foreground hover:bg-muted"
            >
              更新履歴
              <span className="sr-only">（新しいタブで開く）</span>
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          </li>
        </ul>
      </nav>
    </aside>
  );
};

export default Sidebar;

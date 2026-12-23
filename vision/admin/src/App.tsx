import React from "react";
import { Route, BrowserRouter as Router, Routes } from "react-router-dom";
import ProtectedRoute from "./components/ProtectedRoute";
import CreditLimitBanner from "./components/layout/CreditLimitBanner";
import Header from "./components/layout/Header";
import MainContent from "./components/layout/MainContent";
import Sidebar from "./components/layout/Sidebar";
import { AuthProvider } from "./contexts/AuthContext";
import Changelog from "./pages/Changelog";
import Dashboard from "./pages/Dashboard";
import Login from "./pages/Login";
import Setup from "./pages/Setup";
import SiteConfigEdit from "./pages/SiteConfigEdit";
import SystemConfigEdit from "./pages/SystemConfigEdit";
import ThemeChatThreads from "./pages/ThemeChatThreads";
import ThemeClustering from "./pages/ThemeClustering";
import ThemeEdit from "./pages/ThemeEdit";
import ThemeEmbedding from "./pages/ThemeEmbedding";
import ThemeList from "./pages/ThemeList";
import ThemeVectorSearch from "./pages/ThemeVectorSearch";
import UserCreate from "./pages/UserCreate";
import UserEdit from "./pages/UserEdit";
import UserList from "./pages/UserList";

const App: React.FC = () => {
  return (
    <AuthProvider>
      {/* basename は vite の base 設定と一致させる（本番: /admin/、開発: /）*/}
      <Router basename={import.meta.env.BASE_URL}>
        <Routes>
          <Route path="/setup" element={<Setup />} />
          <Route path="/login" element={<Login />} />
          <Route
            path="/*"
            element={
              <ProtectedRoute>
                <div className="flex flex-col h-screen">
                  <Header />
                  <div className="flex flex-1 overflow-hidden">
                    <Sidebar />
                    <MainContent>
                      <CreditLimitBanner />
                      <Routes>
                        <Route path="/" element={<Dashboard />} />
                        <Route path="/themes" element={<ThemeList />} />
                        <Route
                          path="/themes/:themeId"
                          element={<ThemeEdit />}
                        />
                        <Route
                          path="/themes/:themeId/embeddings"
                          element={<ThemeEmbedding />}
                        />
                        <Route
                          path="/themes/:themeId/vector-search"
                          element={<ThemeVectorSearch />}
                        />
                        <Route
                          path="/themes/:themeId/clustering"
                          element={<ThemeClustering />}
                        />
                        <Route
                          path="/themes/:themeId/threads"
                          element={<ThemeChatThreads />}
                        />
                        <Route
                          path="/siteConfig/edit"
                          element={<SiteConfigEdit />}
                        />
                        <Route
                          path="/systemConfig/edit"
                          element={<SystemConfigEdit />}
                        />
                        <Route path="/changelog" element={<Changelog />} />
                        <Route
                          path="/users"
                          element={
                            <ProtectedRoute requireAdmin>
                              <UserList />
                            </ProtectedRoute>
                          }
                        />
                        <Route
                          path="/users/new"
                          element={
                            <ProtectedRoute requireAdmin>
                              <UserCreate />
                            </ProtectedRoute>
                          }
                        />
                        <Route
                          path="/users/:id/edit"
                          element={
                            <ProtectedRoute requireAdmin>
                              <UserEdit />
                            </ProtectedRoute>
                          }
                        />
                      </Routes>
                    </MainContent>
                  </div>
                </div>
              </ProtectedRoute>
            }
          />
        </Routes>
      </Router>
    </AuthProvider>
  );
};

export default App;

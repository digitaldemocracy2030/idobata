import { Navigate, Outlet, createBrowserRouter } from "react-router-dom";
import SiteLoginGate from "./components/auth/SiteLoginGate";
import PageLayout from "./components/layout/PageLayout";
import { AuthProvider } from "./contexts/AuthContext";
import { MockProvider } from "./contexts/MockContext";
import About from "./pages/About";
import CommentsPage from "./pages/CommentsPage";
import HowTo from "./pages/HowTo";
import MyPage from "./pages/MyPage";
import QuestionDetail from "./pages/QuestionDetail";
import ThemeDetail from "./pages/ThemeDetail";
import Themes from "./pages/Themes";
import Top from "./pages/Top";

function App() {
  return <Outlet />;
}

export const router = createBrowserRouter([
  {
    path: "/",
    // サイト設定でログイン必須のときは、ログインするまで中身を出さない。
    // 参加者のプロフィールを取得する AuthProvider は、ログイン前だと 401 になるためゲートの内側に置く
    element: (
      <SiteLoginGate>
        <AuthProvider>
          <MockProvider>
            <App />
          </MockProvider>
        </AuthProvider>
      </SiteLoginGate>
    ),
    children: [
      { index: true, element: <Navigate to="/top" replace /> },
      { path: "legacy/*", element: <Navigate to="/top" replace /> },
      {
        path: "top",
        element: (
          <PageLayout>
            <Top />
          </PageLayout>
        ),
      },
      {
        path: "about",
        element: (
          <PageLayout>
            <About />
          </PageLayout>
        ),
      },
      {
        path: "howto",
        element: (
          <PageLayout>
            <HowTo />
          </PageLayout>
        ),
      },
      {
        path: "themes",
        element: (
          <PageLayout>
            <Themes />
          </PageLayout>
        ),
      },
      {
        path: "themes/:themeId",
        element: (
          <PageLayout hasChatPanel>
            <ThemeDetail />
          </PageLayout>
        ),
      },
      {
        path: "themes/:themeId/questions/:qId",
        element: (
          <PageLayout hasChatPanel>
            <QuestionDetail />
          </PageLayout>
        ),
      },
      {
        path: "themes/:themeId/questions/:qId/comments",
        element: (
          <PageLayout>
            <CommentsPage />
          </PageLayout>
        ),
      },
      {
        path: "mypage",
        element: (
          <PageLayout>
            <MyPage />
          </PageLayout>
        ),
      },
    ],
  },
]);

export default App;

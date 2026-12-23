import { HashRouter, Routes, Route } from "react-router-dom";
import Navbar from "./components/Navbar.jsx";
import DailyLine from "./components/DailyLine.jsx";
import UpdateBanner from "./components/UpdateBanner.jsx";
import LoginGate from "./components/LoginGate.jsx";
import ScrollDock from "./components/ScrollDock.jsx";
import AssistantPanel from "./components/AssistantPanel.jsx";
import { SCROLL_PANEL_ID } from "./scrollPanel.js";
import ApplicationsList from "./pages/ApplicationsList.jsx";
import ApplicationDetail from "./pages/ApplicationDetail.jsx";
import NewApplication from "./pages/NewApplication.jsx";
import NewPackage from "./pages/NewPackage.jsx";
import PipelineBoard from "./pages/PipelineBoard.jsx";
import StatsPage from "./pages/StatsPage.jsx";
import RecruitersBoard from "./pages/RecruitersBoard.jsx";
import TruthBankPage from "./pages/TruthBankPage.jsx";
import GapsPage from "./pages/GapsPage.jsx";
import ResumePage, { BuiltResumePage } from "./pages/ResumePage.jsx";
import HealthPage from "./pages/HealthPage.jsx";
import CostsPage from "./pages/CostsPage.jsx";
import FunnelPage from "./pages/FunnelPage.jsx";
import RejectionsPage from "./pages/RejectionsPage.jsx";
import EvalPage from "./pages/EvalPage.jsx";
import GamePage from "./pages/GamePage.jsx";
import InterviewsPage from "./pages/InterviewsPage.jsx";
import NightlyPage from "./pages/NightlyPage.jsx";
import NightlySettingsPage from "./pages/NightlySettingsPage.jsx";
import SettingsPage from "./pages/SettingsPage.jsx";

export default function App() {
  return (
    <LoginGate>
      <HashRouter>
        <div className="app-shell">
          <Navbar />
          <main className="app-scroll-panel" id={SCROLL_PANEL_ID}>
            <div className="container py-4">
              <UpdateBanner />
              <DailyLine />
              <Routes>
                <Route path="/" element={<ApplicationsList />} />
                <Route path="/applications/new" element={<NewApplication />} />
                <Route path="/packages/new" element={<NewPackage />} />
                <Route path="/applications/:id" element={<ApplicationDetail />} />
                <Route path="/pipeline" element={<PipelineBoard />} />
                <Route path="/nightly" element={<NightlyPage />} />
                <Route path="/nightly/settings" element={<NightlySettingsPage />} />
                <Route path="/stats" element={<StatsPage />} />
                <Route path="/funnel" element={<FunnelPage />} />
                <Route path="/game" element={<GamePage />} />
                <Route path="/rejections" element={<RejectionsPage />} />
                <Route path="/recruiters" element={<RecruitersBoard />} />
                <Route path="/interviews" element={<InterviewsPage />} />
                <Route path="/truth" element={<TruthBankPage />} />
                <Route path="/gaps" element={<GapsPage />} />
                <Route path="/resume" element={<ResumePage />} />
                <Route path="/resume/:folder" element={<BuiltResumePage />} />
                <Route path="/health" element={<HealthPage />} />
                <Route path="/costs" element={<CostsPage />} />
                <Route path="/eval" element={<EvalPage />} />
                <Route path="/settings" element={<SettingsPage />} />
              </Routes>
            </div>
          </main>
          <ScrollDock />
          <AssistantPanel />
        </div>
      </HashRouter>
    </LoginGate>
  );
}

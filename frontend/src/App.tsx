import { useEffect } from "react";
import { useAppStore } from "./stores/appStore";
import { Layout } from "./components/Layout";
import { UploadPage } from "./pages/UploadPage";
import { RemoveBgPage } from "./pages/RemoveBgPage";
import { TouchUpPage } from "./pages/TouchUpPage";
import { ComposePage } from "./pages/ComposePage";
import { ExportPage } from "./pages/ExportPage";

const PAGES = [UploadPage, RemoveBgPage, TouchUpPage, ComposePage, ExportPage];

export default function App() {
  const { currentStep, loadBgModels } = useAppStore();
  const Page = PAGES[currentStep];

  // Loaded here because the sidebar can remove backgrounds from any page
  useEffect(() => {
    void loadBgModels();
  }, [loadBgModels]);

  return (
    <Layout>
      <Page />
    </Layout>
  );
}

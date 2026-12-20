import { useAppStore } from "./stores/appStore";
import { Layout } from "./components/Layout";
import { UploadPage } from "./pages/UploadPage";
import { RemoveBgPage } from "./pages/RemoveBgPage";
import { TouchUpPage } from "./pages/TouchUpPage";
import { ExportPage } from "./pages/ExportPage";

const PAGES = [UploadPage, RemoveBgPage, TouchUpPage, ExportPage];

export default function App() {
  const { currentStep } = useAppStore();
  const Page = PAGES[currentStep];

  return (
    <Layout>
      <Page />
    </Layout>
  );
}

import { useAppStore } from "./stores/appStore";
import { Layout } from "./components/Layout";
import { UploadPage } from "./pages/UploadPage";
import { RemoveBgPage } from "./pages/RemoveBgPage";
import { TouchUpPage } from "./pages/TouchUpPage";

function ExportPlaceholder() {
  return <div className="text-zinc-400 text-center mt-20">Export page (Task 9)</div>;
}

const PAGES = [UploadPage, RemoveBgPage, TouchUpPage, ExportPlaceholder];

export default function App() {
  const { currentStep } = useAppStore();
  const Page = PAGES[currentStep];

  return (
    <Layout>
      <Page />
    </Layout>
  );
}

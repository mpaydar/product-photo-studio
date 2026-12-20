import { useAppStore } from "./stores/appStore";
import { Layout } from "./components/Layout";
import { UploadPage } from "./pages/UploadPage";

function RemoveBgPlaceholder() {
  return <div className="text-zinc-400 text-center mt-20">Remove BG page (Task 7)</div>;
}

function TouchUpPlaceholder() {
  return <div className="text-zinc-400 text-center mt-20">Touch Up page (Task 8)</div>;
}

function ExportPlaceholder() {
  return <div className="text-zinc-400 text-center mt-20">Export page (Task 9)</div>;
}

const PAGES = [UploadPage, RemoveBgPlaceholder, TouchUpPlaceholder, ExportPlaceholder];

export default function App() {
  const { currentStep } = useAppStore();
  const Page = PAGES[currentStep];

  return (
    <Layout>
      <Page />
    </Layout>
  );
}

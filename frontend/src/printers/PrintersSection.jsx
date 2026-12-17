import { useData } from "../data.jsx";
import { PrinterList } from "./PrinterList.jsx";
import { PrinterPage } from "./PrinterPage.jsx";
import { PrinterWebUiPage } from "./PrinterWebUi.jsx";

// The Printers page: the list of printers, one printer's own page, or (a step further in) the printer's own web page
// shown inside Farmhand
export function PrintersSection({ path, setPath, compareSelection, toggleCompareSelect, sort, onSortChange }) {
  const { printers } = useData();
  const view = path[1]; // {printerId}
  if (path[2]?.webUi) return <PrinterWebUiPage printer={printers.find((p) => p.id === path[2].printerId)} />;
  return view ? (
    <PrinterPage
      printerId={view.printerId}
      compareSelection={compareSelection}
      toggleCompareSelect={toggleCompareSelect}
      onDeleted={() => setPath([path[0]])} // back to the list
      onMoved={(printerId) => setPath([path[0], { printerId }])} // to the printer it's a printer profile of now
    />
  ) : (
    <PrinterList setPath={setPath} sort={sort} onSortChange={onSortChange} />
  );
}

import React, { useEffect, useState } from "react";

const CHAPTERS = [
  { id: 0, label: "01 Motor Bay" },
  { id: 1, label: "02 Hydraulic Pump" },
  { id: 2, label: "03 Robotic QC" },
  { id: 3, label: "04 Nagpur & MH Hub" },
];

export const ReferenceUiOverlay: React.FC = () => {
  const [chapter, setChapter] = useState(0);
  const [xray, setXray] = useState(false);
  const [view3dOnly, setView3dOnly] = useState(false);

  useEffect(() => {
    document.body.classList.toggle("view-3d-only", view3dOnly);
    window.dispatchEvent(
      new CustomEvent("partbridge:ref-ui", {
        detail: { chapter, xray, view3dOnly },
      })
    );
  }, [chapter, xray, view3dOnly]);

  return (
    <div
      id="pb-ref-controller"
      className="pb-ref-dock fixed bottom-4 left-4 z-50 flex flex-wrap items-center gap-1.5 rounded-2xl p-1.5 shadow-2xl font-mono text-[10px]"
    >
      {CHAPTERS.map((c) => (
        <button
          key={c.id}
          type="button"
          onClick={() => setChapter(c.id)}
          className={`rounded-xl px-2.5 py-1.5 font-semibold transition cursor-pointer ${
            chapter === c.id
              ? "bg-[#F97316] text-white"
              : "text-slate-300 hover:bg-white/10 hover:text-white"
          }`}
        >
          {c.label}
        </button>
      ))}
      <span className="h-4 w-px bg-white/15 mx-0.5" />
      <button
        type="button"
        onClick={() => setXray((v) => !v)}
        className={`rounded-xl border px-2.5 py-1.5 font-bold transition cursor-pointer ${
          xray
            ? "border-amber-400/60 bg-[#F97316] text-white"
            : "border-cyan-500/35 bg-cyan-500/10 text-[#38BDF8]"
        }`}
      >
        X-Ray Cutaway
      </button>
      <button
        type="button"
        onClick={() => setView3dOnly((v) => !v)}
        className="rounded-xl border border-white/15 bg-white/5 px-2.5 py-1.5 font-bold text-slate-200 hover:bg-white/10 transition cursor-pointer"
      >
        {view3dOnly ? "Show UI" : "View 3D Only"}
      </button>
    </div>
  );
};

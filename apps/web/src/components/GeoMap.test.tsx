import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import L from "leaflet";
import GeoMap from "./GeoMap.js";

const POINT = { type: "Point", coordinates: [10, 20] };

function setTileMeta(content: string | null) {
  document.head.querySelectorAll('meta[name="controlrod-map-tile-url"]').forEach((m) => m.remove());
  if (content === null) return;
  const meta = document.createElement("meta");
  meta.name = "controlrod-map-tile-url";
  meta.content = content;
  document.head.append(meta);
}

afterEach(() => {
  setTileMeta(null);
  vi.restoreAllMocks();
});

describe("GeoMap", () => {
  it("asks for no tiles and says how to turn them on when the installation sets none", () => {
    const tileLayer = vi.spyOn(L, "tileLayer");
    render(<GeoMap data={POINT} />);
    expect(tileLayer).not.toHaveBeenCalled();
    expect(screen.getByText(/map tiles are off/i).textContent).toContain("CONTROLROD_MAP_TILE_URL");
    expect(screen.queryByText(/load map tiles/i)).toBeNull();
  });

  it("loads tiles from the configured template and credits its host", () => {
    setTileMeta("https://{s}.tiles.example.org/{z}/{x}/{y}.png");
    const addTo = vi.fn();
    const tileLayer = vi.spyOn(L, "tileLayer").mockReturnValue({ addTo } as unknown as L.TileLayer);
    render(<GeoMap data={POINT} />);
    expect(tileLayer).toHaveBeenCalledTimes(1);
    expect(tileLayer.mock.calls[0]![0]).toBe("https://{s}.tiles.example.org/{z}/{x}/{y}.png");
    expect(tileLayer.mock.calls[0]![1]).toMatchObject({ attribution: "Map tiles: tiles.example.org" });
    expect(addTo).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/map tiles are off/i)).toBeNull();
  });
});

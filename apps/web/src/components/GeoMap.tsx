import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

/** The installation's tile URL template. The API writes it into the served page (CONTROLROD_MAP_TILE_URL); there is none in development. */
function configuredTileUrl(): string | undefined {
  const content = document.querySelector('meta[name="controlrod-map-tile-url"]')?.getAttribute("content")?.trim();
  return content ? content : undefined;
}

/** The host a tile template loads from, for the attribution line. */
function tileHost(template: string): string {
  try {
    return new URL(template.replace(/^(https?:\/\/)\{s\}\./, "$1").replace(/\{[sxyz]\}/g, "0")).host;
  } catch {
    return "configured source";
  }
}

/** Draws GeoJSON as offline vector geometry, with map tiles underneath only when the installation sets a tile source. */
export default function GeoMap({ data }: { data: unknown }) {
  const el = useRef<HTMLDivElement>(null);
  const tileUrl = configuredTileUrl();

  useEffect(() => {
    if (el.current === null) return;
    const map = L.map(el.current, { scrollWheelZoom: false });
    if (tileUrl) {
      L.tileLayer(tileUrl, { maxZoom: 19, attribution: `Map tiles: ${tileHost(tileUrl)}` }).addTo(map);
    }
    // Leaflet writes colours into SVG attributes, so read the design tokens as values.
    const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const layer = L.geoJSON(data as GeoJSON.GeoJsonObject, {
      style: { color: token("--accent"), weight: 2, fillOpacity: 0.12 },
      // A point is a place, not a call to act: never amber (lib/severity.ts).
      pointToLayer: (_f, latlng) => L.circleMarker(latlng, { radius: 6, color: token("--text-2") }),
    }).addTo(map);
    const bounds = layer.getBounds();
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [20, 20] });
    else map.setView([20, 0], 2);
    return () => {
      map.remove();
    };
  }, [data, tileUrl]);

  return (
    <div>
      {!tileUrl && (
        <p className="small muted" style={{ margin: "0 0 6px" }}>
          Map tiles are off. An installation turns them on with the setting <code>CONTROLROD_MAP_TILE_URL</code>.
        </p>
      )}
      <div ref={el} className="geomap" role="img" aria-label="Map of the GeoJSON output" />
    </div>
  );
}

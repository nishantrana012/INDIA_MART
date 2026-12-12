"use client";

import React, { useEffect, useRef, useState } from "react";
import { APIProvider, AdvancedMarker, InfoWindow, Map as GoogleMap, Pin } from "@vis.gl/react-google-maps";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

export interface MapMarkerItem {
  id: string | number;
  label: string;
  sublabel?: string;
  lat: number;
  lng: number;
  kind?: "office" | "LOW" | "MEDIUM" | "HIGH" | "UNKNOWN";
}

interface LocationMapProps {
  centerLat: number;
  centerLng: number;
  zoom?: number;
  markers: MapMarkerItem[];
  onPickLocation?: (lat: number, lng: number) => void;
  heightClassName?: string;
}

const GOOGLE_MAPS_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY || "";

function pinColor(kind?: MapMarkerItem["kind"]): string {
  switch (kind) {
    case "office":
      return "#4f46e5";
    case "LOW":
      return "#10b981";
    case "MEDIUM":
      return "#f59e0b";
    case "HIGH":
      return "#ef4444";
    default:
      return "#64748b";
  }
}

function GoogleInteractiveMap({
  centerLat,
  centerLng,
  zoom = 12,
  markers,
  onPickLocation,
  heightClassName = "h-56",
}: LocationMapProps) {
  const [activeMarker, setActiveMarker] = useState<MapMarkerItem | null>(null);

  return (
    <div className={`w-full rounded-xl border border-slate-200 overflow-hidden ${heightClassName}`}>
      <APIProvider apiKey={GOOGLE_MAPS_KEY}>
        <GoogleMap
          defaultCenter={{ lat: centerLat, lng: centerLng }}
          center={{ lat: centerLat, lng: centerLng }}
          defaultZoom={zoom}
          mapId="flathunt-map"
          mapTypeControl
          streetViewControl
          onClick={(e) => {
            if (onPickLocation && e.detail.latLng) {
              onPickLocation(
                Math.round(e.detail.latLng.lat * 100000) / 100000,
                Math.round(e.detail.latLng.lng * 100000) / 100000
              );
            }
          }}
        >
          {markers.map((m) => (
            <AdvancedMarker
              key={m.id}
              position={{ lat: m.lat, lng: m.lng }}
              onClick={() => setActiveMarker(m)}
            >
              <Pin
                background={pinColor(m.kind)}
                borderColor="#ffffff"
                glyphColor="#ffffff"
                glyph={m.kind === "office" ? "★" : String(m.id).slice(0, 2)}
              />
            </AdvancedMarker>
          ))}
          {activeMarker && (
            <InfoWindow
              position={{ lat: activeMarker.lat, lng: activeMarker.lng }}
              onCloseClick={() => setActiveMarker(null)}
            >
              <div className="text-xs">
                <div className="font-semibold text-slate-900">{activeMarker.label}</div>
                {activeMarker.sublabel && (
                  <div className="text-slate-600 mt-0.5">{activeMarker.sublabel}</div>
                )}
              </div>
            </InfoWindow>
          )}
        </GoogleMap>
      </APIProvider>
    </div>
  );
}

function LeafletFallbackMap({
  centerLat,
  centerLng,
  zoom = 12,
  markers,
  onPickLocation,
  heightClassName = "h-56",
}: LocationMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const onPickRef = useRef(onPickLocation);

  useEffect(() => {
    onPickRef.current = onPickLocation;
  }, [onPickLocation]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [centerLat, centerLng],
      zoom,
      scrollWheelZoom: true,
    });

    const tileUrl =
      process.env.NEXT_PUBLIC_TILE_URL || "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
    L.tileLayer(tileUrl, {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    map.on("click", (e: L.LeafletMouseEvent) => {
      if (onPickRef.current) {
        onPickRef.current(
          Math.round(e.latlng.lat * 100000) / 100000,
          Math.round(e.latlng.lng * 100000) / 100000
        );
      }
    });

    mapRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const bounds: Array<[number, number]> = [];

    for (const m of markers) {
      const color = pinColor(m.kind);
      const isOffice = m.kind === "office";
      const icon = L.divIcon({
        className: "flathunt-map-pin",
        html: `<div style="display:flex;align-items:center;justify-content:center;width:${isOffice ? 28 : 22}px;height:${isOffice ? 28 : 22}px;border-radius:9999px;background:${color};color:#fff;font-size:11px;font-weight:700;border:2px solid #fff;box-shadow:0 2px 6px rgba(15,23,42,0.35);">${isOffice ? "★" : String(m.id).slice(0, 2)}</div>`,
        iconSize: [isOffice ? 28 : 22, isOffice ? 28 : 22],
        iconAnchor: [isOffice ? 14 : 11, isOffice ? 14 : 11],
      });

      const marker = L.marker([m.lat, m.lng], { icon });
      const popupRoot = document.createElement("div");
      popupRoot.style.fontSize = "12px";
      const titleEl = document.createElement("strong");
      titleEl.textContent = m.label;
      popupRoot.appendChild(titleEl);
      if (m.sublabel) {
        const subEl = document.createElement("div");
        subEl.style.color = "#475569";
        subEl.style.marginTop = "2px";
        subEl.textContent = m.sublabel;
        popupRoot.appendChild(subEl);
      }
      marker.bindPopup(popupRoot);
      marker.addTo(group);
      bounds.push([m.lat, m.lng]);
    }

    if (bounds.length > 1) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14 });
    } else {
      map.setView([centerLat, centerLng], zoom);
    }
  }, [centerLat, centerLng, zoom, markers]);

  return (
    <div
      ref={containerRef}
      className={`w-full rounded-xl border border-slate-200 overflow-hidden z-0 ${heightClassName}`}
    />
  );
}

export function LocationMap(props: LocationMapProps) {
  if (GOOGLE_MAPS_KEY) {
    return <GoogleInteractiveMap {...props} />;
  }
  return <LeafletFallbackMap {...props} />;
}

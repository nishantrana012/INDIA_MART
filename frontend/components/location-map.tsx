"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from "@vis.gl/react-google-maps";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

export interface MapMarkerItem {
  id: string | number;
  label: string;
  sublabel?: string;
  lat: number;
  lng: number;
  kind?: "office" | "LOW" | "MEDIUM" | "HIGH" | "UNKNOWN" | "stop";
  stepNumber?: number;
}

export interface MapRouteItem {
  id: string;
  points: Array<[number, number]>;
  color?: string;
  active?: boolean;
  dashed?: boolean;
  etaLabel?: string;
}

export interface MapRingItem {
  lat: number;
  lng: number;
  radiusMeters: number;
  color?: string;
  label?: string;
}

export interface MapPoiItem {
  id: string;
  name: string;
  category: "transit" | "groceries" | "healthcare";
  lat: number;
  lng: number;
  walk_minutes?: number | null;
}

interface LocationMapProps {
  centerLat: number;
  centerLng: number;
  zoom?: number;
  markers: MapMarkerItem[];
  routes?: MapRouteItem[];
  rings?: MapRingItem[];
  pois?: MapPoiItem[];
  selectedMarkerId?: string | number | null;
  onSelectMarker?: (marker: MapMarkerItem) => void;
  onPickLocation?: (lat: number, lng: number) => void;
  showTraffic?: boolean;
  animateActiveRoute?: boolean;
  heightClassName?: string;
}

const GOOGLE_MAPS_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY || "";

function pinColor(kind?: MapMarkerItem["kind"]): string {
  switch (kind) {
    case "office":
      return "#4f46e5";
    case "stop":
      return "#0f172a";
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

function poiIconMeta(cat: MapPoiItem["category"]): { bg: string; glyph: string; title: string } {
  if (cat === "transit") return { bg: "#0284c7", glyph: "M", title: "Transit / Metro" };
  if (cat === "groceries") return { bg: "#16a34a", glyph: "G", title: "Groceries" };
  return { bg: "#e11d48", glyph: "+", title: "Healthcare" };
}

function GoogleMapOverlays({
  markers,
  routes,
  rings,
  showTraffic,
  centerLat,
  centerLng,
  zoom,
}: {
  markers: MapMarkerItem[];
  routes: MapRouteItem[];
  rings: MapRingItem[];
  showTraffic: boolean;
  centerLat: number;
  centerLng: number;
  zoom: number;
}) {
  const map = useMap();
  const mapsLib = useMapsLibrary("maps");

  useEffect(() => {
    if (!map) return;
    if (markers.length > 1 || routes.some((r) => r.points.length > 1)) {
      const bounds = new google.maps.LatLngBounds();
      markers.forEach((m) => bounds.extend({ lat: m.lat, lng: m.lng }));
      routes.forEach((r) => r.points.forEach(([lat, lng]) => bounds.extend({ lat, lng })));
      map.fitBounds(bounds, 48);
    } else {
      map.panTo({ lat: centerLat, lng: centerLng });
      map.setZoom(zoom);
    }
  }, [map, markers, routes, centerLat, centerLng, zoom]);

  useEffect(() => {
    if (!map || !mapsLib) return;
    const createdPolylines: google.maps.Polyline[] = [];
    const createdCircles: google.maps.Circle[] = [];
    let trafficLayer: google.maps.TrafficLayer | null = null;

    if (showTraffic) {
      trafficLayer = new mapsLib.TrafficLayer();
      trafficLayer.setMap(map);
    }

    for (const ring of rings) {
      const circle = new mapsLib.Circle({
        map,
        center: { lat: ring.lat, lng: ring.lng },
        radius: ring.radiusMeters,
        strokeColor: ring.color || "#6366f1",
        strokeOpacity: 0.45,
        strokeWeight: 1.5,
        fillColor: ring.color || "#6366f1",
        fillOpacity: 0.05,
        clickable: false,
      });
      createdCircles.push(circle);
    }

    for (const r of routes) {
      if (r.points.length < 2) continue;
      const path = r.points.map(([lat, lng]) => ({ lat, lng }));
      if (r.active) {
        createdPolylines.push(
          new mapsLib.Polyline({
            map,
            path,
            strokeColor: "#ffffff",
            strokeOpacity: 0.9,
            strokeWeight: 8,
            zIndex: 4,
          })
        );
      }
      createdPolylines.push(
        new mapsLib.Polyline({
          map,
          path,
          strokeColor: r.color || (r.active ? "#4f46e5" : "#94a3b8"),
          strokeOpacity: r.active ? 0.95 : 0.6,
          strokeWeight: r.active ? 5 : 3,
          zIndex: r.active ? 5 : 2,
          icons: r.dashed
            ? [
                {
                  icon: { path: "M 0,-1 0,1", strokeOpacity: 1, scale: 3 },
                  offset: "0",
                  repeat: "14px",
                },
              ]
            : undefined,
        })
      );
    }

    return () => {
      createdPolylines.forEach((p) => p.setMap(null));
      createdCircles.forEach((c) => c.setMap(null));
      if (trafficLayer) trafficLayer.setMap(null);
    };
  }, [map, mapsLib, routes, rings, showTraffic]);

  return null;
}

function GoogleInteractiveMap({
  centerLat,
  centerLng,
  zoom = 12,
  markers,
  routes = [],
  rings = [],
  pois = [],
  selectedMarkerId,
  onSelectMarker,
  onPickLocation,
  showTraffic = true,
  heightClassName = "h-56",
}: LocationMapProps) {
  const [activeMarker, setActiveMarker] = useState<MapMarkerItem | null>(null);
  const [activePoi, setActivePoi] = useState<MapPoiItem | null>(null);

  return (
    <div className={`relative w-full rounded-xl border border-slate-200 overflow-hidden ${heightClassName}`}>
      <APIProvider apiKey={GOOGLE_MAPS_KEY}>
        <GoogleMap
          defaultCenter={{ lat: centerLat, lng: centerLng }}
          defaultZoom={zoom}
          mapId="flathunt-map"
          mapTypeControl
          streetViewControl
          gestureHandling="greedy"
          onClick={(e) => {
            if (onPickLocation && e.detail.latLng) {
              onPickLocation(
                Math.round(e.detail.latLng.lat * 100000) / 100000,
                Math.round(e.detail.latLng.lng * 100000) / 100000
              );
            }
          }}
        >
          <GoogleMapOverlays
            markers={markers}
            routes={routes}
            rings={rings}
            showTraffic={showTraffic}
            centerLat={centerLat}
            centerLng={centerLng}
            zoom={zoom}
          />
          {markers.map((m) => {
            const isSelected = selectedMarkerId !== undefined && selectedMarkerId === m.id;
            return (
              <AdvancedMarker
                key={m.id}
                position={{ lat: m.lat, lng: m.lng }}
                onClick={() => {
                  setActiveMarker(m);
                  setActivePoi(null);
                  onSelectMarker?.(m);
                }}
              >
                <Pin
                  background={pinColor(m.kind)}
                  borderColor={isSelected ? "#0f172a" : "#ffffff"}
                  glyphColor="#ffffff"
                  scale={isSelected || m.kind === "office" ? 1.2 : 1.0}
                  glyph={
                    m.kind === "office"
                      ? "★"
                      : m.stepNumber !== undefined
                      ? String(m.stepNumber)
                      : String(m.id).slice(0, 3)
                  }
                />
              </AdvancedMarker>
            );
          })}
          {pois.map((poi) => {
            const meta = poiIconMeta(poi.category);
            return (
              <AdvancedMarker
                key={poi.id}
                position={{ lat: poi.lat, lng: poi.lng }}
                onClick={() => {
                  setActivePoi(poi);
                  setActiveMarker(null);
                }}
              >
                <Pin
                  background={meta.bg}
                  borderColor="#ffffff"
                  glyphColor="#ffffff"
                  scale={0.8}
                  glyph={meta.glyph}
                />
              </AdvancedMarker>
            );
          })}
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
          {activePoi && (
            <InfoWindow
              position={{ lat: activePoi.lat, lng: activePoi.lng }}
              onCloseClick={() => setActivePoi(null)}
            >
              <div className="text-xs">
                <div className="font-semibold text-slate-900">{activePoi.name}</div>
                <div className="text-slate-600 mt-0.5">
                  {poiIconMeta(activePoi.category).title}
                  {activePoi.walk_minutes ? ` · ${activePoi.walk_minutes} min walk` : ""}
                </div>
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
  routes = [],
  rings = [],
  pois = [],
  selectedMarkerId,
  onSelectMarker,
  onPickLocation,
  animateActiveRoute = true,
  heightClassName = "h-56",
}: LocationMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const onPickRef = useRef(onPickLocation);
  const onSelectRef = useRef(onSelectMarker);
  const animRef = useRef<number | null>(null);

  useEffect(() => {
    onPickRef.current = onPickLocation;
  }, [onPickLocation]);

  useEffect(() => {
    onSelectRef.current = onSelectMarker;
  }, [onSelectMarker]);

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
      if (animRef.current) {
        window.clearInterval(animRef.current);
        animRef.current = null;
      }
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const routeKey = useMemo(
    () =>
      routes
        .map((r) => `${r.id}:${r.active ? 1 : 0}:${r.points.length}:${r.etaLabel || ""}`)
        .join("|"),
    [routes]
  );

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    if (animRef.current) {
      window.clearInterval(animRef.current);
      animRef.current = null;
    }

    group.clearLayers();
    const bounds: Array<[number, number]> = [];

    // 1. Commute radius rings
    for (const ring of rings) {
      L.circle([ring.lat, ring.lng], {
        radius: ring.radiusMeters,
        color: ring.color || "#6366f1",
        weight: 1.5,
        dashArray: "4 4",
        fillColor: ring.color || "#6366f1",
        fillOpacity: 0.04,
      }).addTo(group);
      if (ring.label) {
        const labelLat = ring.lat + ring.radiusMeters / 111320;
        const ringIcon = L.divIcon({
          className: "flathunt-ring-label",
          html: `<div style="background:rgba(255,255,255,0.88);border:1px solid #cbd5e1;border-radius:9999px;padding:1px 6px;font-size:10px;font-weight:600;color:#475569;white-space:nowrap;">${ring.label}</div>`,
          iconSize: [48, 16],
          iconAnchor: [24, 8],
        });
        L.marker([labelLat, ring.lng], { icon: ringIcon, interactive: false }).addTo(group);
      }
    }

    // 2. Delivery-app-style route polylines + ETA pills
    let activePoints: Array<[number, number]> | null = null;
    for (const r of routes) {
      if (r.points.length < 2) continue;
      if (r.active) {
        L.polyline(r.points, {
          color: "#ffffff",
          weight: 9,
          opacity: 0.9,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(group);
        activePoints = r.points;
      }
      L.polyline(r.points, {
        color: r.color || (r.active ? "#4f46e5" : "#94a3b8"),
        weight: r.active ? 5 : 3,
        opacity: r.active ? 0.95 : 0.65,
        dashArray: r.dashed ? "6 6" : undefined,
        lineCap: "round",
        lineJoin: "round",
      }).addTo(group);

      if (r.etaLabel) {
        const mid = r.points[Math.floor(r.points.length / 2)];
        const pill = L.divIcon({
          className: "flathunt-eta-pill",
          html: `<div style="display:inline-flex;align-items:center;gap:4px;background:${r.active ? "#1e1b4b" : "#ffffff"};color:${r.active ? "#ffffff" : "#334155"};border:1.5px solid ${r.active ? "#818cf8" : "#cbd5e1"};border-radius:9999px;padding:2px 8px;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(15,23,42,0.25);">${r.etaLabel}</div>`,
          iconSize: [90, 22],
          iconAnchor: [45, 11],
        });
        L.marker(mid, { icon: pill, interactive: false }).addTo(group);
      }
      for (const pt of r.points) {
        bounds.push(pt);
      }
    }

    // 3. Nearby POIs (Transit, Groceries, Healthcare)
    for (const poi of pois) {
      const meta = poiIconMeta(poi.category);
      const poiIcon = L.divIcon({
        className: "flathunt-poi-pin",
        html: `<div style="display:flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:6px;background:${meta.bg};color:#fff;font-size:10px;font-weight:700;border:1.5px solid #fff;box-shadow:0 1px 4px rgba(15,23,42,0.3);">${meta.glyph}</div>`,
        iconSize: [20, 20],
        iconAnchor: [10, 10],
      });
      const m = L.marker([poi.lat, poi.lng], { icon: poiIcon });
      const pop = document.createElement("div");
      pop.style.fontSize = "11px";
      const strong = document.createElement("strong");
      strong.textContent = poi.name;
      pop.appendChild(strong);
      const detail = document.createElement("div");
      detail.style.color = "#475569";
      detail.textContent = `${meta.title}${poi.walk_minutes ? ` · ${poi.walk_minutes} min walk` : ""}`;
      pop.appendChild(detail);
      m.bindPopup(pop);
      m.addTo(group);
      bounds.push([poi.lat, poi.lng]);
    }

    // 4. Property, Stop & Office markers
    for (const m of markers) {
      const color = pinColor(m.kind);
      const isOffice = m.kind === "office";
      const isSelected = selectedMarkerId !== undefined && selectedMarkerId === m.id;
      const size = isOffice || isSelected ? 30 : 24;
      const badgeText = isOffice
        ? "★"
        : m.stepNumber !== undefined
        ? String(m.stepNumber)
        : String(m.id).slice(0, 3);
      const icon = L.divIcon({
        className: "flathunt-map-pin",
        html: `<div style="display:flex;align-items:center;justify-content:center;width:${size}px;height:${size}px;border-radius:9999px;background:${color};color:#fff;font-size:11px;font-weight:700;border:${isSelected ? "3px solid #0f172a" : "2px solid #fff"};box-shadow:0 2px 8px rgba(15,23,42,0.4);transform:${isSelected ? "scale(1.12)" : "scale(1)"};">${badgeText}</div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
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
      marker.on("click", () => {
        onSelectRef.current?.(m);
      });
      marker.addTo(group);
      bounds.push([m.lat, m.lng]);
    }

    // 5. Delivery-style animated courier/commute pulse dot along active route
    if (animateActiveRoute && activePoints && activePoints.length >= 2) {
      let stepIdx = 0;
      const pulseIcon = L.divIcon({
        className: "flathunt-route-pulse",
        html: `<div style="width:12px;height:12px;border-radius:9999px;background:#4f46e5;border:2.5px solid #ffffff;box-shadow:0 0 0 4px rgba(79,70,229,0.28);"></div>`,
        iconSize: [12, 12],
        iconAnchor: [6, 6],
      });
      const pulseMarker = L.marker(activePoints[0], { icon: pulseIcon, interactive: false }).addTo(group);
      const pts = activePoints;
      animRef.current = window.setInterval(() => {
        stepIdx = (stepIdx + Math.max(1, Math.floor(pts.length / 28))) % pts.length;
        pulseMarker.setLatLng(pts[stepIdx]);
      }, 140);
    }

    if (bounds.length > 1) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
    } else if (bounds.length === 1) {
      map.flyTo(bounds[0], Math.max(zoom, 14), { duration: 0.5 });
    } else {
      map.setView([centerLat, centerLng], zoom);
    }
  }, [centerLat, centerLng, zoom, markers, routeKey, rings, pois, selectedMarkerId, animateActiveRoute, routes]);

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

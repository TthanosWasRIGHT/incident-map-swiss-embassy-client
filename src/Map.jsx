import React, { useEffect, useRef } from "react";
import mapboxgl from "mapbox-gl";
import { initializeApp } from "firebase/app";
import { getDatabase, ref, onValue, off } from "firebase/database";
import "mapbox-gl/dist/mapbox-gl.css";
import embassyIcon from "./assets/swiss-embassy.png";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

mapboxgl.accessToken = import.meta.env.VITE_MAPBOX_ACCESS_TOKEN;

const INCIDENTS_PATH =
  import.meta.env.VITE_INCIDENTS_PATH || "swiss-embassy-nairobi/incidents";

const NAIROBI_CENTER = [36.8219, -1.2921];

const SWISS_EMBASSY = {
  name: "Embassy of Switzerland",
  coordinates: [36.800844022881144, -1.228534605643466],
};

function distanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;

  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const dot = (color) => ({
  width: "18px",
  height: "18px",
  backgroundColor: color,
  borderRadius: "50%",
  display: "inline-block",
  marginRight: "10px",
});

const Map = () => {
  const mapContainer = useRef(null);
  const map = useRef(null);

  const popupRef = useRef(null);
  const firebaseRef = useRef(null);
  const firebaseHandlerRef = useRef(null);
  const onLoadHandlerRef = useRef(null);

  useEffect(() => {
    if (map.current) return;

    map.current = new mapboxgl.Map({
      container: mapContainer.current,
      style: "mapbox://styles/mapbox/light-v10",
      center: NAIROBI_CENTER,
      zoom: 11,
      minZoom: 10,
      maxZoom: 17,
    });

    map.current.addControl(new mapboxgl.NavigationControl(), "top-right");

    onLoadHandlerRef.current = () => {
      const m = map.current;
      if (!m) return;

      // Embassy custom icon
      const embassyMarker = document.createElement("img");
      embassyMarker.src = embassyIcon;
      embassyMarker.style.width = "50px";
      embassyMarker.style.height = "50px";
      embassyMarker.style.cursor = "pointer";
      embassyMarker.style.filter = "drop-shadow(0 0 10px rgba(213,43,30,0.9))";

      new mapboxgl.Marker({ element: embassyMarker, anchor: "center" })
        .setLngLat(SWISS_EMBASSY.coordinates)
        .setPopup(
          new mapboxgl.Popup({ offset: 30 }).setHTML(`
            <div style="font-family: sans-serif;">
              <strong>Embassy of Switzerland</strong>
            </div>
          `)
        )
        .addTo(m);

      const labelLayerId = m
        .getStyle()
        .layers?.find((layer) => layer.type === "symbol" && layer.layout?.["text-field"])
        ?.id;

      const incidentsRef = ref(db, INCIDENTS_PATH);
      firebaseRef.current = incidentsRef;

      const handleSnapshot = (snapshot) => {
        const data = snapshot.val();

        const geojson = {
          type: "FeatureCollection",
          features: data
            ? Object.values(data)
                .filter((i) => i?.lat != null && i?.lon != null)
                .map((incident) => {
                  const lat = parseFloat(incident.lat);
                  const lon = parseFloat(incident.lon);

                  const kmFromEmbassy = distanceKm(
                    lat,
                    lon,
                    SWISS_EMBASSY.coordinates[1],
                    SWISS_EMBASSY.coordinates[0]
                  ).toFixed(2);

                  return {
                    type: "Feature",
                    geometry: {
                      type: "Point",
                      coordinates: [lon, lat],
                    },
                    properties: {
                      county: incident.county || incident.district || "N/A",
                      time: incident.time || "N/A",
                      title: incident.title || "N/A",
                      weight: incident.weight || 1,
                      kmFromEmbassy,
                    },
                  };
                })
            : [],
        };

        if (!m.getSource("incidents")) {
          m.addSource("incidents", { type: "geojson", data: geojson });
        } else {
          m.getSource("incidents").setData(geojson);
        }

        if (!m.getLayer("heatmap")) {
          m.addLayer(
            {
              id: "heatmap",
              type: "heatmap",
              source: "incidents",
              paint: {
                "heatmap-weight": ["get", "weight"],
                "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 10, 1, 17, 3],
                "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 10, 8, 17, 40],
                "heatmap-opacity": 0.65,
                "heatmap-color": [
                  "interpolate",
                  ["linear"],
                  ["heatmap-density"],
                  0,
                  "rgba(0, 0, 255, 0)",
                  0.1,
                  "blue",
                  0.3,
                  "cyan",
                  0.5,
                  "lime",
                  0.7,
                  "yellow",
                  0.9,
                  "orange",
                  1,
                  "red",
                ],
              },
            },
            labelLayerId
          );
        }

        if (!m.getLayer("points")) {
          m.addLayer({
            id: "points",
            type: "circle",
            source: "incidents",
            paint: {
              "circle-radius": 8,
              "circle-color": "#111111",
              "circle-opacity": 0.01,
            },
          });

          m.on("mousemove", "points", (e) => {
            const feature = e.features?.[0];
            if (!feature) return;

            const props = feature.properties || {};
            const coords = feature.geometry.coordinates.slice();

            if (popupRef.current) popupRef.current.remove();

            popupRef.current = new mapboxgl.Popup({
              closeButton: false,
              closeOnClick: false,
            })
              .setLngLat(coords)
              .setHTML(`
                <div style="background-color: rgba(0,0,0,0.88); padding: 14px 16px; border-radius: 10px; color: white; font-family: sans-serif; max-width: 280px;">
                  <strong>AREA:</strong> ${props.county || "N/A"}<br/>
                  <strong>TIME:</strong> ${props.time || "N/A"}<br/>
                  <strong>INCIDENT:</strong> ${props.title || "N/A"}<br/>
                  <strong>DISTANCE:</strong> ${props.kmFromEmbassy} km from Embassy of Switzerland
                </div>
              `)
              .addTo(m);
          });

          m.on("mouseleave", "points", () => {
            if (popupRef.current) popupRef.current.remove();
            popupRef.current = null;
          });
        }
      };

      firebaseHandlerRef.current = handleSnapshot;
      onValue(incidentsRef, handleSnapshot);
    };

    map.current.on("load", onLoadHandlerRef.current);

    return () => {
      const m = map.current;

      if (popupRef.current) popupRef.current.remove();
      popupRef.current = null;

      if (firebaseRef.current && firebaseHandlerRef.current) {
        off(firebaseRef.current, "value", firebaseHandlerRef.current);
      }

      if (m && onLoadHandlerRef.current) {
        m.off("load", onLoadHandlerRef.current);
      }

      if (m) {
        m.remove();
        map.current = null;
      }
    };
  }, []);

  return (
    <>
      <div ref={mapContainer} style={{ height: "100vh", width: "100vw" }} />

      <div
        style={{
          position: "absolute",
          top: "20px",
          left: "20px",
          backgroundColor: "rgba(0, 0, 0, 0.85)",
          color: "#fff",
          padding: "14px 16px",
          borderRadius: "10px",
          fontSize: "15px",
          fontFamily: "sans-serif",
          maxWidth: "320px",
          lineHeight: "1.5",
          zIndex: 1,
        }}
      >
        <strong style={{ fontSize: "17px", display: "block", marginBottom: "6px" }}>
          Nairobi Incident Heatmap
        </strong>
        Reference point: Embassy of Switzerland
      </div>

      <div
        style={{
          position: "absolute",
          bottom: "30px",
          left: "20px",
          backgroundColor: "rgba(0, 0, 0, 0.85)",
          color: "#fff",
          padding: "18px 20px",
          borderRadius: "10px",
          fontSize: "16px",
          fontFamily: "sans-serif",
          maxWidth: "280px",
          lineHeight: "1.6",
          zIndex: 1,
        }}
      >
        <strong style={{ fontSize: "18px", display: "block", marginBottom: "10px" }}>
          Heatmap Key
        </strong>
        <div><span style={dot("blue")} /> Low Density</div>
        <div><span style={dot("lime")} /> Moderate Density</div>
        <div><span style={dot("yellow")} /> High Density</div>
        <div><span style={dot("red")} /> Critical Hotspot</div>
      </div>
    </>
  );
};

export default Map;
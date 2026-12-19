import { useNavigate } from "react-router-dom";
import { useAppStore } from "../store/useAppStore";
import type { RailId } from "../components/Rail";

/** Navegación del rail para pantallas que no son Home (Hub, Setup, etc.). */
export function useRailNav() {
  const navigate = useNavigate();
  const reload = useAppStore((s) => s.reload);
  const vodSource = useAppStore((s) => s.vodSource);
  return (id: RailId) => {
    switch (id) {
      case "hub": navigate("/hub"); break;
      case "live": navigate("/home?tab=live"); break;
      case "movies": navigate(vodSource === "explore" ? "/explore?type=movie" : "/home?tab=movies"); break;
      case "series": navigate(vodSource === "explore" ? "/explore?type=series" : "/home?tab=series"); break;
      case "favorites": navigate("/home?tab=favorites"); break;
      case "search": navigate("/search"); break;
      case "explore": navigate("/explore"); break;
      case "reload": reload(); break;
      case "settings": navigate("/setup"); break;
    }
  };
}

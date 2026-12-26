import { hydrateRoot } from "react-dom/client"
import { parts } from "./parts.tsx"
import "../styles.css"

for (const [id, Part] of Object.entries(parts)) {
  const place = document.getElementById(id)
  if (place !== null) {
    hydrateRoot(place, <Part />)
  }
}

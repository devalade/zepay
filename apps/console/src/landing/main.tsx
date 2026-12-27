import { tellScreen } from "@zepay/kit/parts/tell-screen"
import { hydrateRoot } from "react-dom/client"
import { parts } from "./parts.tsx"
import "../styles.css"

tellScreen("landing", "/")

for (const [id, Part] of Object.entries(parts)) {
  const place = document.getElementById(id)
  if (place !== null) {
    hydrateRoot(place, <Part />)
  }
}

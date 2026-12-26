import { hydrateRoot } from "react-dom/client"
import { Rehearsal } from "./Rehearsal.tsx"
import "../styles.css"

const place = document.getElementById("rehearsal")

if (place !== null) {
  hydrateRoot(place, <Rehearsal />)
}

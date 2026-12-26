import { watchErrors } from "@zepay/kit/parts/watch-errors"
import { start } from "./app/start.tsx"
import "./styles.css"

watchErrors("console")

const root = document.getElementById("root")

if (root !== null) {
  await start(root)
}

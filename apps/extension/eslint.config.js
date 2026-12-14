import base from "@trs/eslint-config"
import globals from "globals"

export default [
  { ignores: [".wxt/**", ".output/**"] },
  ...base,
  { files: ["src/**/*.ts"], languageOptions: { globals: { ...globals.browser } } },
]

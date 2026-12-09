// O plugin @capacitor/background-runner usa um .aar local que o Android Gradle Plugin
// novo não deixa empacotar dentro de outra biblioteca. Aqui o plugin passa a só compilar
// contra ele (compileOnly) e o app inclui o .aar (ver android/app/build.gradle).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const f = "node_modules/@capacitor/background-runner/android/build.gradle";
if (existsSync(f)) {
  const s = readFileSync(f, "utf8");
  const out = s.replace("implementation files('src/main/libs/android-js-engine-release.aar')", "compileOnly files('src/main/libs/android-js-engine-release.aar')");
  if (out !== s) writeFileSync(f, out);
}

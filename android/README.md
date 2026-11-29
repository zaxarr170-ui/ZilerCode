# ZilerCode Android

Минимальная WebView-обёртка для ZilerCode.

## Что внутри

- `app/src/main/assets/www/` — веб-файлы ZilerCode
- `MainActivity.java` — WebView, JS + DOM storage включены
- `minSdk 24`, `targetSdk/compileSdk 34`

## Сборка на ПК (проще всего)

1. Установи Android Studio (или Android SDK + JDK 17).
2. Открой папку `android/` как проект.
3. Дождись синхронизации Gradle.
4. Build → Build APK(s).

APK будет в `app/build/outputs/apk/debug/app-debug.apk`.

## Сборка из командной строки

```bash
cd android
# нужен ANDROID_HOME / Android SDK + JDK 17
gradle assembleDebug
```

## После изменений в веб-части

Скопируй обновлённые файлы из корня ZilerCode в `android/app/src/main/assets/www/`:

```bash
cp index.html manifest.json sw.js rules.md android/app/src/main/assets/www/
cp -r css js icons android/app/src/main/assets/www/
```

## Что добавить потом

- Доступ к файлам: SAF (`ACTION_OPEN_DOCUMENT`) или `MANAGE_EXTERNAL_STORAGE` (осторожно с Play).
- JavaScript bridge (`addJavascriptInterface`) для управления файлами/телефоном из веб-кода.
- Зашифрованное хранение API-ключа вместо localStorage.
- Нормальный Google-вход через Custom Tabs / Credential Manager (WebView GSI блокируется).

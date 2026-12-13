(function (global) {
    "use strict";

    var MONACO = "https://unpkg.com/monaco-editor@latest/min/";

    function installMonaco() {
        if (!global.MonacoEnvironment) {
            global.MonacoEnvironment = {
                getWorkerUrl: function () {
                    return "data:text/javascript;charset=utf-8," +
                        "self.MonacoEnvironment={baseUrl:" + JSON.stringify(MONACO) + "};" +
                        "importScripts(" + JSON.stringify(MONACO + "vs/base/worker/workerMain.js") + ");";
                }
            };
        }
        if (global.require && global.require.config) {
            global.require.config({ paths: { vs: MONACO + "vs" } });
        }
    }

    function hashName() {
        var hash = global.location.hash || "";
        return hash.charAt(0) === "#" ? hash.substring(1) : hash;
    }

    function loadSample(options) {
        var name = options.name != null ? options.name : hashName();
        var fallback = options.fallback;
        if (!name) return Promise.resolve(fallback);

        var folder = options.folder || "";
        if (folder && folder.charAt(folder.length - 1) !== "/") folder += "/";
        var extension = options.extension || "";
        if (extension.charAt(0) !== ".") extension = "." + extension;

        return fetch(folder + name + extension)
            .then(function (res) {
                if (!res.ok) throw new Error("File not found");
                return res.text();
            })
            .catch(function () {
                return fallback;
            });
    }

    function createEditor(options) {
        installMonaco();
        var sample = {
            folder: options.sampleFolder,
            extension: options.sampleExtension,
            fallback: options.fallback
        };

        return loadSample(sample).then(function (code) {
            return new Promise(function (resolve) {
                global.require(["vs/editor/editor.main"], function () {
                    var config = {
                        value: code,
                        language: options.language,
                        theme: "vs-dark",
                        fontSize: 14,
                        automaticLayout: true,
                        minimap: { enabled: false }
                    };
                    var extra = options.editorOptions || {};
                    Object.keys(extra).forEach(function (key) {
                        config[key] = extra[key];
                    });

                    var element = options.element || document.getElementById("editor");
                    var editor = global.monaco.editor.create(element, config);
                    if (options.onRun) {
                        editor.addCommand(
                            global.monaco.KeyMod.CtrlCmd | global.monaco.KeyCode.Enter,
                            options.onRun
                        );
                    }
                    global.addEventListener("hashchange", function () {
                        loadSample(sample).then(function (next) {
                            editor.setValue(next);
                            if (options.onHash) options.onHash(next, editor);
                        });
                    });
                    if (options.onReady) options.onReady(editor, code);
                    resolve(editor);
                });
            });
        });
    }

    function downloadText(filename, content, mime) {
        var blob = new Blob([content], { type: mime || "text/plain" });
        var link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(function () { URL.revokeObjectURL(link.href); }, 1500);
    }

    function bindFileInput(input, getEditor) {
        if (!input) return;
        input.addEventListener("change", function (event) {
            var file = event.target.files && event.target.files[0];
            if (!file) return;
            var reader = new FileReader();
            reader.onload = function (loadEvent) {
                var editor = typeof getEditor === "function" ? getEditor() : getEditor;
                if (editor) editor.setValue(String(loadEvent.target.result || ""));
            };
            reader.readAsText(file);
            event.target.value = "";
        });
    }

    function terminalEl(id) {
        return document.getElementById(id || "terminal");
    }

    function clearTerminal(id) {
        var term = terminalEl(id);
        if (term) term.textContent = "";
    }

    function layoutEditors() {
        if (!global.monaco || !global.monaco.editor || !global.monaco.editor.getEditors) return;
        global.monaco.editor.getEditors().forEach(function (editor) {
            editor.layout();
        });
    }

    function isColumnSplit(container) {
        return global.getComputedStyle(container).flexDirection.indexOf("column") === 0;
    }

    function installSplit(container) {
        if (!container || container.dataset.splitReady === "1") return;
        var panes = Array.prototype.filter.call(container.children, function (el) {
            return el.tagName !== "SCRIPT" && el.tagName !== "LINK" && !el.classList.contains("ide-split");
        });
        if (panes.length < 2) return;

        var before = panes[0];
        var after = panes[1];
        var handle = document.createElement("div");
        handle.className = "ide-split";
        handle.tabIndex = 0;
        handle.setAttribute("role", "separator");
        handle.setAttribute("aria-label", "Resize editor and runtime");
        handle.title = "Drag to resize. Double-click to reset.";
        container.insertBefore(handle, after);
        container.dataset.splitReady = "1";

        var storageKey = "simpleide-split:" + global.location.pathname;
        var ratio = null;
        var dragging = false;

        function syncAxis() {
            var column = isColumnSplit(container);
            handle.dataset.axis = column ? "column" : "row";
            handle.setAttribute("aria-orientation", column ? "horizontal" : "vertical");
        }

        function applyRatio(next) {
            syncAxis();
            ratio = Math.max(0.12, Math.min(0.88, next));
            var column = handle.dataset.axis === "column";
            var rect = container.getBoundingClientRect();
            var total = column ? rect.height : rect.width;
            var handleSize = column ? handle.offsetHeight : handle.offsetWidth;
            var available = total - handleSize;
            var min = 140;
            if (available < min * 2) return;
            var size = Math.round(available * ratio);
            size = Math.max(min, Math.min(available - min, size));
            ratio = size / available;
            before.style.setProperty("flex", "0 0 " + size + "px", "important");
            before.style.setProperty("width", column ? "auto" : size + "px", "important");
            before.style.setProperty("height", column ? size + "px" : "auto", "important");
            before.style.setProperty("min-width", "0", "important");
            before.style.setProperty("min-height", "0", "important");
            before.style.setProperty("max-width", "none", "important");
            after.style.setProperty("flex", "1 1 0", "important");
            after.style.setProperty("min-width", "0", "important");
            after.style.setProperty("min-height", "0", "important");
            handle.setAttribute("aria-valuemin", "0");
            handle.setAttribute("aria-valuemax", "100");
            handle.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
            layoutEditors();
        }

        function resetSplit() {
            ratio = null;
            ["flex", "width", "height", "max-width", "min-width", "min-height"].forEach(function (prop) {
                before.style.removeProperty(prop);
                after.style.removeProperty(prop);
            });
            try { global.localStorage.removeItem(storageKey); } catch (err) { /* storage blocked */ }
            handle.removeAttribute("aria-valuenow");
            layoutEditors();
        }

        function pointerRatio(event) {
            var rect = container.getBoundingClientRect();
            var column = isColumnSplit(container);
            var total = column ? rect.height : rect.width;
            var pos = column ? event.clientY - rect.top : event.clientX - rect.left;
            return total ? pos / total : 0.5;
        }

        handle.addEventListener("pointerdown", function (event) {
            if (event.button !== 0) return;
            dragging = true;
            handle.classList.add("dragging");
            document.body.style.userSelect = "none";
            handle.setPointerCapture(event.pointerId);
            event.preventDefault();
        });
        handle.addEventListener("pointermove", function (event) {
            if (!dragging) return;
            applyRatio(pointerRatio(event));
        });
        function endDrag(event) {
            if (!dragging) return;
            dragging = false;
            handle.classList.remove("dragging");
            document.body.style.userSelect = "";
            try { handle.releasePointerCapture(event.pointerId); } catch (err) { /* already released */ }
            if (ratio != null) {
                try { global.localStorage.setItem(storageKey, String(ratio)); } catch (err) { /* storage blocked */ }
            }
        }
        handle.addEventListener("pointerup", endDrag);
        handle.addEventListener("pointercancel", endDrag);
        handle.addEventListener("dblclick", function (event) {
            event.preventDefault();
            resetSplit();
        });
        handle.addEventListener("keydown", function (event) {
            var column = isColumnSplit(container);
            var grow = column ? event.key === "ArrowDown" : event.key === "ArrowRight";
            var shrink = column ? event.key === "ArrowUp" : event.key === "ArrowLeft";
            if (!grow && !shrink) return;
            var current = ratio == null ? 0.5 : ratio;
            var step = event.shiftKey ? 0.08 : 0.03;
            applyRatio(grow ? current + step : current - step);
            if (ratio != null) {
                try { global.localStorage.setItem(storageKey, String(ratio)); } catch (err) { /* storage blocked */ }
            }
            event.preventDefault();
        });

        global.addEventListener("resize", function () {
            syncAxis();
            if (ratio != null) applyRatio(ratio);
        });

        syncAxis();
        try {
            var saved = parseFloat(global.localStorage.getItem(storageKey));
            if (!isNaN(saved)) applyRatio(saved);
        } catch (err) { /* storage blocked */ }
    }

    function installPageSplits() {
        var container = document.getElementById("container");
        if (container) installSplit(container);
        var sidebar = document.getElementById("sidebar");
        var stage = document.getElementById("canvasContainer");
        if (sidebar && stage && sidebar.parentElement === stage.parentElement) {
            installSplit(sidebar.parentElement);
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", installPageSplits);
    } else {
        installPageSplits();
    }

    function writeLine(text, type, id) {
        var term = terminalEl(id);
        if (!term) return;
        var line = document.createElement("div");
        line.className = type || "log";
        if (text && typeof text === "object") {
            try {
                line.textContent = JSON.stringify(text, null, 2);
            } catch (err) {
                line.textContent = String(text);
            }
        } else {
            line.textContent = text == null ? "" : String(text).replace(/\n$/, "");
        }
        term.appendChild(line);
        term.scrollTop = term.scrollHeight;
    }

    global.SimpleIDE = {
        installMonaco: installMonaco,
        loadSample: loadSample,
        createEditor: createEditor,
        downloadText: downloadText,
        bindFileInput: bindFileInput,
        clearTerminal: clearTerminal,
        writeLine: writeLine,
        installSplit: installSplit
    };
}(window));

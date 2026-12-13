/* Auto-start bridge polling — runs inside QWebEngine so XMLHttpRequest is available.
   Polls the MCP bridge at :54321 every 500ms and forwards commands to the Script Engine.
   No manual bootstrap paste required on any platform. */
(function startBridge() {
    var port = 54321;
    var indicator = null;

    function setStatus(connected) {
        if (!indicator) return;
        indicator.style.background = connected ? "#28a745" : "#6c757d";
        indicator.title = connected ? "MCP Bridge: connected" : "MCP Bridge: waiting...";
    }

    function poll() {
        var x = new XMLHttpRequest();
        x.open("GET", "http://127.0.0.1:" + port + "/next", true);
        x.timeout = 800;
        x.onload = function () {
            setStatus(true);
            if (x.status === 200 && x.responseText) {
                $se("runCode", x.responseText);
            }
        };
        x.onerror = x.ontimeout = function () { setStatus(false); };
        x.send();
    }

    window.addEventListener("DOMContentLoaded", function () {
        /* Inject a small status dot next to the Run button */
        indicator = document.createElement("span");
        indicator.style.cssText = "display:inline-block;width:10px;height:10px;border-radius:50%;background:#6c757d;margin-left:8px;vertical-align:middle;";
        indicator.title = "MCP Bridge: waiting...";
        var runBtn = document.querySelector("button.btn-outline-success");
        if (runBtn) runBtn.parentNode.insertBefore(indicator, runBtn.nextSibling);
        showRunStatus("Ready", "text-secondary");
        setInterval(poll, 500);
    });
})();

function copyToClipboard() {
    var currentCode = document.getElementById("codeeditor").value;
    navigator.clipboard.writeText(currentCode);
}

function pasteFromClipboard() {
    navigator.clipboard.readText()
    .then((clipboardText) => {
        document.getElementById("codeeditor").value = clipboardText;
    })
}

// Removes // and /* */ comments while leaving string contents alone.
// Newlines are kept so line numbers still match the editor.
function stripComments(code) {
    var out = "";
    var quote = null;
    for (var i = 0; i < code.length; i++) {
        var c = code[i], n = code[i + 1];
        if (quote) {
            out += c;
            if (c === "\\") { out += n || ""; i++; }
            else if (c === quote || c === "\n") quote = null;
        } else if (c === '"' || c === "'") {
            quote = c;
            out += c;
        } else if (c === "/" && n === "/") {
            while (i < code.length && code[i] !== "\n") i++;
            out += "\n";
        } else if (c === "/" && n === "*") {
            i += 2;
            while (i < code.length && !(code[i] === "*" && code[i + 1] === "/")) {
                if (code[i] === "\n") out += "\n";
                i++;
            }
            i++;
        } else {
            out += c;
        }
    }
    return out;
}

// Heuristic check for lines that probably end a statement without a semicolon.
// executeCode() joins every line, so the next statement would run straight on and
// the whole script fails to parse. Returns the 1-based line numbers to look at.
// It can flag valid code, so the caller offers "Run anyway".
function findMissingSemicolons(code) {
    var lines = code.split(/\r?\n/).map(function (l) { return l.trim(); });
    var found = [];
    for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        if (!line || !/[\w$)\]"'`]$/.test(line)) continue;
        // block headers and bare else/do/try: the next line is their body
        if (/^(\}\s*)?(if|for|while|switch|catch|function)\b.*\)$/.test(line)) continue;
        if (/(^|[\s}])(else|do|try|finally)$/.test(line)) continue;
        var next = "";
        for (var j = i + 1; j < lines.length && !next; j++) next = lines[j];
        // the last statement does not need one; a continuation on the next line is fine
        if (!next || /^[}\])\.,?:+\-*\/%&|=<>{]/.test(next)) continue;
        found.push(i + 1);
    }
    return found;
}
function executeCode(skipCheck) {
    var code = stripComments(document.getElementById("codeeditor").value);
    if (skipCheck !== true) {
        var missing = findMissingSemicolons(code);
        if (missing.length) {
            showSemicolonWarning(missing);
            return;
        }
    }
    code = code.replace(/\r?\n/g, "");
    showRunStatus("Running...", "text-secondary");
    $se("runCode", code).then((result) => {
        // runCode returns true on success, false on a runtime error and nothing on a syntax error
        if (result === true) {
            showRunStatus("Run finished at " + new Date().toLocaleTimeString(), "text-success");
        } else {
            showRunStatus("Run failed at " + new Date().toLocaleTimeString() + " (see the error message)", "text-danger");
        }
    }).catch(() => {
        showRunStatus("Run failed at " + new Date().toLocaleTimeString(), "text-danger");
    });
}

function showRunStatus(message, colourClass) {
    var status = document.getElementById("runstatus");
    if (!status) {
        // create the status line if index.html does not have one
        status = document.createElement("span");
        status.id = "runstatus";
        var runBtn = document.querySelector("button.btn-outline-success");
        if (!runBtn) return;
        runBtn.parentNode.appendChild(status);
    }
    status.textContent = message;
    status.className = "small ms-2 " + colourClass;
}

function showSemicolonWarning(lines) {
    showRunStatus("Possible missing semicolon on line " + lines.join(", ") + ". ", "text-warning");
    var status = document.getElementById("runstatus");
    if (!status) return;
    var btn = document.createElement("button");
    btn.className = "btn btn-sm btn-outline-warning shadow-none py-0";
    btn.textContent = "Run anyway";
    btn.onclick = function () { executeCode(true); };
    status.appendChild(btn);
}
function exportToEditor() {
    $se("exportNetwork").then((code) => {
        // an empty result means there is nothing to export: leave the editor alone
        if (!code) {
            showRunStatus("Nothing to export", "text-secondary");
            return;
        }
        document.getElementById("codeeditor").value = code;
        saveCode();
        showRunStatus("Exported at " + new Date().toLocaleTimeString(), "text-success");
    })
}
function clearEditor() {
    document.getElementById("codeeditor").value = "";
}

function saveCode() {
    let code = document.getElementById("codeeditor").value;
    $putData("code", code);
}

function loadCode() {
    $getData("code").then((code) => {
        document.getElementById("codeeditor").value = code;
    })
}
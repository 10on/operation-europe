"""Build a clean Ghidra project of main.exe and export pseudo-C of every function (hub #89).

Run with the pyghidra venv from operation-europe-research/ (-I: otherwise scripts/ghidra shadows the Java package):
  C:/oe-tools/venv/Scripts/python.exe -I scripts/ghidra/export_decomp.py C:/oe-tools/decomp <out-dir>

Differences from the MCP project:
- "Non-Returning Functions - Discovered" is off: it marked random() 19f6:00d4 as no-return and cut 345 call sites;
- functions that read AX/DX/BX before writing them get these registers as parameters (MS C _fastcall order AX, DX, BX),
  so call arguments are visible.
Output: one .c file per code segment, index.json (address, name, params, callers, callees). Local only, not for git.
"""
import hashlib
import json
import os
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SHA = "0b33be2fd37b965e5b92d1881f34226c1608eff6d0358787a7cb5049f218e9df"
NAMES = {"19f6:00a2": "rand", "19f6:00ca": "srand", "19f6:00d4": "random"}
os.environ.setdefault("GHIDRA_INSTALL_DIR", r"C:\Tools\ghidra_12.2_PUBLIC")


def main(project_dir, out):
    exe = ROOT / "private/mcp-002/main.exe"
    assert hashlib.sha256(exe.read_bytes()).hexdigest() == SHA
    project_dir.mkdir(parents=True, exist_ok=True)
    out.mkdir(parents=True, exist_ok=True)
    work = project_dir / "main.exe"
    work.write_bytes(exe.read_bytes())

    import pyghidra
    pyghidra.start()
    from ghidra.app.decompiler import DecompInterface, DecompileOptions
    from ghidra.program.flatapi import FlatProgramAPI
    from ghidra.program.model.data import Undefined2DataType, Undefined1DataType
    from ghidra.program.model.listing import Function, ParameterImpl, ReturnParameterImpl, VariableStorage
    from ghidra.program.model.symbol import SourceType
    from ghidra.util.task import ConsoleTaskMonitor
    from java.util import ArrayList

    with pyghidra.open_program(str(work), project_location=str(project_dir), project_name="oe-decomp", analyze=False) as flat:
        prog = flat.getCurrentProgram()
        mon = ConsoleTaskMonitor()
        tx = prog.startTransaction("setup")
        opts = prog.getOptions("Analyzers")
        for name in list(opts.getOptionNames()):
            if str(name).startswith("Non-Returning Functions - Discovered") and "." not in str(name):
                opts.setBoolean(name, False)
        prog.endTransaction(tx, True)
        flat.analyzeAll(prog)

        tx = prog.startTransaction("abi")
        fm = prog.getFunctionManager()
        cleared = []
        for f in fm.getFunctions(True):
            if f.hasNoReturn():
                cleared.append(str(f.getEntryPoint()))
        for addr, name in NAMES.items():
            a = flat.toAddr(addr)
            f = fm.getFunctionAt(a) or flat.createFunction(a, name)
            f.setName(name, SourceType.USER_DEFINED)

        di = DecompInterface()
        di.setOptions(DecompileOptions())
        di.openProgram(prog)
        regs = [prog.getRegister(r) for r in ("AX", "DX", "BX")]

        def inputs(f):
            """Which of AX/DX/BX the decompiler sees as live on entry."""
            hf = di.decompileFunction(f, 60, mon).getHighFunction()
            found = {}
            if hf is None:
                return found
            it = hf.getLocalSymbolMap().getSymbols()
            while it.hasNext():
                n = str(it.next().getName())
                if n.startswith("in_"):
                    r = n[3:].split("_")[0]
                    for full in ("AX", "DX", "BX"):
                        if r in (full, full[0] + "L"):
                            found[full] = max(found.get(full, 0), 2 if r == full else 1)
            return found

        params, pending = {}, list(fm.getFunctions(True))
        for _ in range(4):                       # callers reveal their own inputs once callees have parameters
            changed = []
            for f in pending:
                found = inputs(f)
                old = params.get(f, {})
                new = {r: max(found.get(r, 0), old.get(r, 0)) for r in ("AX", "DX", "BX") if r in found or r in old}
                if new == old or not new:
                    continue
                params[f] = new
                lst = ArrayList()
                stack = [p for p in f.getParameters() if p.isStackVariable()]
                for r, name in zip(regs, ("AX", "DX", "BX")):
                    if name in new:
                        lst.add(ParameterImpl("p" + name, Undefined2DataType.dataType, r, prog))
                for p in stack:
                    lst.add(ParameterImpl(p.getName(), p.getDataType(), p.getVariableStorage(), prog))
                ret = ReturnParameterImpl(Undefined2DataType.dataType, VariableStorage(prog, regs[0]), prog)
                try:
                    f.updateFunction(None, ret, lst, Function.FunctionUpdateType.CUSTOM_STORAGE, True, SourceType.USER_DEFINED)
                    changed.append(f)
                except Exception as e:
                    print("abi failed", f.getEntryPoint(), e)
            print("pass: changed", len(changed))
            if not changed:
                break
            pending = {c for f in changed for c in f.getCallingFunctions(mon)}
        prog.endTransaction(tx, True)

        index, text = [], defaultdict(list)
        for f in fm.getFunctions(True):
            at = str(f.getEntryPoint())
            r = di.decompileFunction(f, 90, mon)
            d = r.getDecompiledFunction()
            code = str(d.getC()) if d else f"/* decompile failed: {r.getErrorMessage()} */\n"
            text[at.split(":")[0]].append(f"// {at}\n{code}")
            index.append({"at": at, "name": str(f.getName()), "size": int(f.getBody().getNumAddresses()), "ok": d is not None,
                          "regs": sorted(params.get(f, {})),
                          "callers": sorted(str(c.getEntryPoint()) for c in f.getCallingFunctions(mon)),
                          "callees": sorted(str(c.getEntryPoint()) for c in f.getCalledFunctions(mon))})
        for seg, parts in text.items():
            (out / f"{seg}.c").write_text("\n".join(parts).replace("\r", ""), encoding="utf-8")
        (out / "index.json").write_text(json.dumps({"main_exe_sha256": SHA, "still_noreturn": cleared, "functions": index}, indent=1), encoding="utf-8")
        print("functions", len(index), "failed", sum(not i["ok"] for i in index), "with register params", len(params), "noreturn", cleared)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))

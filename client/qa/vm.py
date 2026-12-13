#!/usr/bin/env python3
# Copyright 2026 The Outline Authors
# SPDX-License-Identifier: Apache-2.0
"""Boot a disposable desktop QA guest on the host architecture."""

import argparse
import json
from html import escape
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile
import uuid

QA = Path(__file__).resolve().parent


def target(system, machine, guest):
    arch = {"arm64": "aarch64", "aarch64": "aarch64",
            "x86_64": "x86_64", "amd64": "x86_64"}.get(machine.lower())
    accel = {"Linux": "kvm", "Darwin": "hvf"}.get(system)
    if not arch or not accel:
        raise ValueError(f"Unsupported host {system} {machine}")
    if arch == "aarch64":
        package_arch = "arm64"
    else:
        package_arch = "ia32" if guest == "windows" else "amd64"
    suffix = "exe" if guest == "windows" else "deb"
    return arch, accel, f"Outline-Client-{package_arch}.{suffix}"


def host_machine():
    machine = platform.machine()
    if platform.system() == "Darwin" and machine == "x86_64":
        # Rosetta reports the architecture of the translated Python process.
        translated = subprocess.run(["sysctl", "-in", "sysctl.proc_translated"],
                                    capture_output=True)
        if translated.stdout.strip() == b"1":
            return "arm64"
    return machine


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def package_for_run(options, arch, artifact):
    """An explicit package always wins. Reuse is an opt-in for development."""
    if options.installer:
        return options.installer / artifact if options.installer.is_dir() else options.installer
    root = QA.parents[1]
    build_dir = root / "output/client/electron/build"
    build_arch = "arm64" if arch == "aarch64" else "x64"
    if options.guest == "windows":
        build_arch = "arm64" if arch == "aarch64" else "ia32"
        go_arch = "386" if build_arch == "ia32" else "arm64"
        build_dir /= f"windows-{go_arch}-debug/installer"
    package = build_dir / artifact
    if not options.reuse or not package.is_file():
        run("npm", "run", "action", "client/electron/build", options.guest,
            "--", "--arch", build_arch, "--buildMode=debug", cwd=root)
    return package


def media(tmp, options):
    # Rock Ridge and Joliet preserve Node module paths on both OSes.
    tree = tmp / "media"
    tree.mkdir()
    for name in ("linux.sh", "windows.ps1", "desktop.mjs", "network.mjs", "feedback.mjs", "CHECKLIST.md", "report.mjs", "package.json"):
        shutil.copyfile(QA / name, tree / name)
    shutil.copytree(QA / "node_modules" / "playwright-core",
                    tree / "node_modules" / "playwright-core")
    ext = options.installer.suffix.lower()
    shutil.copyfile(options.installer, tree / ("installer" + ext))
    if options.previous:
        shutil.copyfile(options.previous, tree / ("previous" + ext))
    for variable, filename in (("OUTLINE_QA_LIVE", "live.json"),
                               ("OUTLINE_QA_VERSION", "version.txt"),
                               ("OUTLINE_QA_SIGNER", "signer.txt")):
        if os.environ.get(variable):
            (tree / filename).write_text(os.environ[variable], encoding="utf-8")
    if os.environ.get("OUTLINE_QA_FEEDBACK") == "1":
        (tree / "feedback").touch()
    if options.software:
        (tree / "slow").touch()
    shutil.copyfile(QA / "cloud-init.sh", tree / "user-data")
    (tree / "meta-data").write_text(f"instance-id: qa-{uuid.uuid4()}\nlocal-hostname: outline-qa\n")
    run("xorriso", "-as", "mkisofs", "-quiet", "-J", "-joliet-long", "-R",
        "-V", "cidata", "-o", tmp / "payload.iso", tree)
    with (tmp / "results.img").open("wb") as disk:
        disk.truncate(16 * 1024 * 1024)
    run("mformat", "-i", tmp / "results.img", "-v", "QA_RESULT", "::")


def boot(tmp, options, arch, accel):
    # Only the overlay and optional private copy of EFI variables are writable.
    base = options.image.resolve(strict=True)
    run("qemu-img", "create", "-q", "-f", "qcow2", "-F", "qcow2",
        "-b", base, tmp / "system.qcow2")
    if options.guest == "linux":
        info = json.loads(run("qemu-img", "info", "--output=json", base,
                              capture_output=True).stdout)
        if info["virtual-size"] < 12 * 1024**3:
            run("qemu-img", "resize", "-q", tmp / "system.qcow2", "12G")
    machine = "virt" if arch == "aarch64" else "q35"
    gpu = "virtio-vga" if arch == "x86_64" else "virtio-gpu-pci"
    if arch == "aarch64" and options.guest == "windows":
        gpu = "ramfb"  # Windows on Arm needs a linear UEFI framebuffer.
    args = [f"qemu-system-{arch}", "-machine", machine, "-accel", accel,
            "-cpu", "max" if accel == "tcg" else "host", "-smp", "2",
            "-m", "4096", "-display", "none", "-monitor", "unix:monitor.sock,server=on,wait=off",
            "-serial", "file:serial.log", "-no-reboot",
            "-drive", "if=none,id=os,file=system.qcow2,format=qcow2",
            "-device", ("virtio-blk-pci,drive=os,bootindex=1" if options.guest == "linux"
                        else "nvme,drive=os,serial=outlineqa,bootindex=1"),
            "-nic", "user,model=virtio-net-pci",
            "-device", "qemu-xhci", "-device", gpu,
            "-drive", "if=none,id=payload,media=cdrom,file=payload.iso,format=raw,readonly=on",
            "-device", "usb-storage,drive=payload",
            "-drive", "if=none,id=result,file=results.img,format=raw",
            "-device", "usb-storage,drive=result,removable=on"]
    if platform.system() == "Darwin" and arch == "aarch64":
        args = ["arch", "-arm64", *args]
    if options.firmware:
        # Paths relative to cwd also avoid QEMU comma escaping in user paths.
        (tmp / "firmware.fd").symlink_to(options.firmware.resolve(strict=True))
        args += ["-drive", "if=pflash,format=raw,unit=0,readonly=on,file=firmware.fd"]
    if options.efi_vars:
        shutil.copyfile(options.efi_vars, tmp / "vars.fd")
        args += ["-drive", "if=pflash,format=raw,unit=1,file=vars.fd"]
    print(f"Booting {options.guest} {arch} with {accel}", flush=True)
    try:
        run(*args, cwd=tmp, timeout=options.timeout)
    finally:
        # Read only after QEMU has exited and flushed the removable drive.
        result = subprocess.run(["mtype", "-i", tmp / "results.img", "::qa.log"],
                                capture_output=True)
        if result.returncode == 0:
            sys.stdout.buffer.write(result.stdout)
            sys.stdout.flush()
        if options.results:
            options.results.mkdir(parents=True, exist_ok=True)
            folder = Path(tempfile.mkdtemp(prefix=f"{options.guest}-{arch}-", dir=options.results))
            if (tmp / "serial.log").exists():
                shutil.copyfile(tmp / "serial.log", folder / "serial.log")
            for filename in ("report.json", "report.html", "about.png", "qa.log", "farsi-home.png", "farsi-add.png", "status.txt"):
                subprocess.run(["mcopy", "-i", tmp / "results.img", "::" + filename, folder],
                               capture_output=True)
            report = folder / "report.html"
            if not report.is_file():
                # A guest can fail before Node or the package suite starts.
                message = f"No client report returned by the {options.guest} {arch} guest."
                report.write_text(
                    "<!doctype html><meta charset=utf-8><title>Incomplete QA run</title>"
                    f"<h1>Incomplete QA run</h1><p>{escape(message)}</p>"
                    + " ".join(f'<a href="{name}">{name}</a>'
                               for name in ("serial.log", "qa.log") if (folder / name).is_file()),
                    encoding="utf-8")
            print(f"QA report: {report}")
    status = run("mtype", "-i", tmp / "results.img", "::status.txt", capture_output=True)
    if status.stdout.strip() != b"0":
        raise ValueError("Guest preflight failed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("guest", choices=("linux", "windows"))
    parser.add_argument("--image", type=Path, required=True, help="clean native qcow2 image")
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--installer", type=Path, help="test this package without rebuilding")
    source.add_argument("--reuse", action="store_true", help="use existing build output, or build if missing")
    parser.add_argument("--previous", type=Path, help="optional previous installer for upgrade")
    parser.add_argument("--firmware", type=Path, help="UEFI code pflash (required for ARM64)")
    parser.add_argument("--efi-vars", type=Path, help="matching UEFI variables template")
    parser.add_argument("--software", action="store_true", help="explicit slow diagnostic mode")
    parser.add_argument("--results", type=Path, default=QA.parents[1] / "output/client/qa", help="save logs and preflight evidence under this directory")
    parser.add_argument("--timeout", type=int, default=1800, help="guest deadline in seconds")
    options = parser.parse_args()
    arch, accel, artifact = target(platform.system(), host_machine(), options.guest)
    if not (QA / "node_modules/playwright-core/package.json").is_file():
        parser.error("Install the QA driver with npm ci --prefix client/qa")
    if arch == "aarch64" and not options.firmware:
        emulator = shutil.which("qemu-system-aarch64")
        if emulator:
            share = Path(emulator).resolve().parents[1] / "share"
            candidates = [(share / "qemu/edk2-aarch64-code.fd", share / "qemu/edk2-arm-vars.fd"),
                          (share / "AAVMF/AAVMF_CODE.fd", share / "AAVMF/AAVMF_VARS.fd")]
            for code, variables in candidates:
                if code.is_file() and variables.is_file():
                    options.firmware = code
                    options.efi_vars = options.efi_vars or variables
                    break
        if not options.firmware:
            parser.error("Supply --firmware and --efi-vars for the ARM64 guest")
    if options.efi_vars and not options.firmware:
        parser.error("--efi-vars requires --firmware")
    if accel == "kvm" and not options.software and not os.access("/dev/kvm", os.R_OK | os.W_OK):
        parser.error("This account needs read/write access to /dev/kvm")
    if not options.image.is_file():
        parser.error(f"Missing base image: {options.image}")
    options.installer = package_for_run(options, arch, artifact)
    if options.previous and options.previous.is_dir():
        options.previous = options.previous / artifact
    for package in (options.installer, options.previous):
        if package and (not package.is_file() or package.suffix.lower() != Path(artifact).suffix):
            parser.error(f"Expected an existing {Path(artifact).suffix} package: {package}")
    print(f"Testing {options.installer}", flush=True)
    with tempfile.TemporaryDirectory(prefix="outline-qa-") as scratch:
        tmp = Path(scratch)
        media(tmp, options)
        boot(tmp, options, arch, "tcg" if options.software else accel)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(str(error))

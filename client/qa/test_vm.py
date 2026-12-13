# Copyright 2026 The Outline Authors
# SPDX-License-Identifier: Apache-2.0

import unittest

from unittest.mock import patch

from vm import host_machine, target


class NativeGuests(unittest.TestCase):
    def test_matrix(self):
        for system, accel in (("Linux", "kvm"), ("Darwin", "hvf")):
            for host, arch in (("arm64", "aarch64"), ("aarch64", "aarch64"),
                               ("x86_64", "x86_64"), ("AMD64", "x86_64")):
                for guest in ("windows", "linux"):
                    with self.subTest(host=host, system=system, guest=guest):
                        cpu = "arm64" if arch == "aarch64" else {
                            "windows": "ia32", "linux": "amd64"}[guest]
                        ext = "exe" if guest == "windows" else "deb"
                        self.assertEqual(target(system, host, guest),
                                         (arch, accel, f"Outline-Client-{cpu}.{ext}"))

    @patch("vm.platform.system", return_value="Darwin")
    @patch("vm.platform.machine", return_value="x86_64")
    @patch("vm.subprocess.run")
    def test_rosetta_uses_physical_architecture(self, sysctl, _machine, _system):
        sysctl.return_value.stdout = b"1\n"
        self.assertEqual(host_machine(), "arm64")
        sysctl.return_value.stdout = b""
        self.assertEqual(host_machine(), "x86_64")

    def test_unsupported(self):
        for system, cpu in (("Linux", "i686"), ("Windows", "AMD64")):
            with self.assertRaises(ValueError):
                target(system, cpu, "linux")


class PackageSelection(unittest.TestCase):
    def setUp(self):
        from tempfile import TemporaryDirectory
        from pathlib import Path
        from types import SimpleNamespace
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.qa = Path(self.tmp.name) / 'client/qa'
        self.opts = SimpleNamespace(guest='linux', reuse=False, installer=None)

    def test_fresh_and_reuse(self):
        from vm import package_for_run
        with patch('vm.QA', self.qa), patch('vm.run') as build:
            output = package_for_run(self.opts, 'aarch64', 'Outline-Client-arm64.deb')
            build.assert_called_once_with('npm', 'run', 'action', 'client/electron/build',
                                         'linux', '--', '--arch', 'arm64', '--buildMode=debug',
                                         cwd=self.qa.parents[1])
            self.opts.reuse = True
            build.reset_mock()
            package_for_run(self.opts, 'aarch64', output.name)
            build.assert_called_once()
            output.parent.mkdir(parents=True)
            output.touch()
            build.reset_mock()
            self.assertEqual(package_for_run(self.opts, 'aarch64', output.name), output)
            build.assert_not_called()

    def test_explicit_file_and_windows_output(self):
        from vm import package_for_run
        with patch('vm.QA', self.qa), patch('vm.run') as build:
            self.opts.guest = 'windows'
            output = package_for_run(self.opts, 'x86_64', 'Outline-Client-ia32.exe')
            self.assertEqual(output.parent.name, 'installer')
            self.assertEqual(output.parent.parent.name, 'windows-386-debug')
            build.reset_mock()
            self.opts.installer = self.qa / 'Candidate 42.exe'
            self.assertEqual(package_for_run(self.opts, 'x86_64', output.name), self.opts.installer)
            build.assert_not_called()

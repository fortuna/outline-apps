# Copyright 2026 The Outline Authors
# SPDX-License-Identifier: Apache-2.0

import unittest

from vm import target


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

    def test_unsupported(self):
        for system, cpu in (("Linux", "i686"), ("Windows", "AMD64")):
            with self.assertRaises(ValueError):
                target(system, cpu, "linux")

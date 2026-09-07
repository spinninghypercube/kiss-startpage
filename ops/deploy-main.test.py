"""Exercise deployment transitions with isolated services, source and state."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("deploy-main.sh").read_text()

class Deployment(unittest.TestCase):
    def run_case(self, fail):
        with tempfile.TemporaryDirectory() as tmp:
            base=Path(tmp)
            root=base/"app"; state=base/"state"; data=base/"data"
            old=root/"current"; old.mkdir(parents=True)
            (old/".release-commit").write_text("old\n")
            data.mkdir(); (data/"users.json").write_text('{"preserved":true}')
            fixture=base/"source"
            for d in ["backend-go","frontend-svelte","ops","maintainer"]:
                (fixture/d).mkdir(parents=True)
            (fixture/"maintainer/smoke-local.sh").write_text("exit 0\n")
            (fixture/"ops/deploy-main.sh").write_text(SCRIPT)
            (fixture/"ops/backup.sh").write_text(
                '#!/bin/bash\nmkdir -p "$4"\ntar -czf "$4/kiss-startpage-backup-test.tar.gz" -C "$2" .\n')
            tools=base/"bin"; tools.mkdir()
            scripts={
                "git": 'case "$*" in *rev-parse*) echo new;; *archive*) tar -cf - -C "$FIXTURE" .;; esac',
                "go": "exit 0",
                "npm": 'test "$FAIL" != build',
                "npx": "exit 0",
                "systemctl": 'echo "$*" >> "$EVENTS"',
                "curl": 'test "$FAIL" != health',
                "sleep": "exit 0",
            }
            for name, body in scripts.items():
                p=tools/name;p.write_text("#!/bin/bash\n"+body+"\n");p.chmod(0o755)
            installed=base/"installed";installed.mkdir()
            script=SCRIPT.replace(
                "export PATH=/usr/local/go/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
                'export PATH="$TOOLS:/usr/bin:/bin"'
            ).replace("/var/lib/kiss-startpage-deploy",str(state)).replace(
                "/opt/kiss-startpage",str(root)
            ).replace("/var/lib/kiss-startpage",str(data)).replace(
                "/usr/local/libexec",str(installed))
            p=base/"run.sh";p.write_text(script)
            env={**os.environ,"TOOLS":str(tools),"FAIL":fail,"FIXTURE":str(fixture),"EVENTS":str(base/"events")}
            result=subprocess.run(["bash",str(p)],env=env,capture_output=True,text=True)
            events=(base/"events").read_text() if (base/"events").exists() else ""
            if fail:
                self.assertNotEqual(result.returncode,0,result.stdout+result.stderr)
                self.assertEqual((root/"current/.release-commit").read_text().strip(),"old")
                self.assertEqual((state/"failed").read_text().strip(),"new")
            else:
                self.assertEqual(result.returncode,0,result.stdout+result.stderr)
                self.assertEqual((root/"current/.release-commit").read_text().strip(),"new")
                self.assertEqual((state/"active").read_text().strip(),"new")
            self.assertEqual((data/"users.json").read_text(),'{"preserved":true}')
            if fail=="build":
                self.assertEqual(events,"")
            else:
                self.assertIn("stop kiss-startpage-api",events)
                self.assertIn("start kiss-startpage-api",events)

    def test_failed_build_does_not_stop_production(self): self.run_case("build")
    def test_success_activates_exact_commit(self): self.run_case("")
    def test_failed_health_restores_previous_release(self): self.run_case("health")

if __name__=="__main__": unittest.main()

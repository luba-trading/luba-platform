"""Runs the database tests against a throwaway local PostgreSQL.

    pip install pgserver
    python supabase/tests/run.py            # all test files
    python supabase/tests/run.py withdrawals  # only files whose name contains this

It applies local_supabase_stub.sql (minimal stand-ins for Supabase's auth and
storage schemas), then every migration in order, then each NN_*.sql test file.
Every test file runs in one transaction that is rolled back, so tests never
leak into each other. The first failed assertion stops that file and the run
exits non-zero.
"""
import glob, os, subprocess, sys, tempfile

import pgserver

HERE = os.path.dirname(os.path.abspath(__file__))
MIGRATIONS = sorted(glob.glob(os.path.join(HERE, '..', 'migrations', '*.sql')))
TESTS = sorted(glob.glob(os.path.join(HERE, '[0-9][0-9]_*.sql')))
PSQL = os.path.join(os.path.dirname(pgserver.__file__), 'pginstall', 'bin',
                    'psql.exe' if os.name == 'nt' else 'psql')


def psql(uri, path):
    r = subprocess.run([PSQL, uri, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', path],
                       capture_output=True, text=True)
    return r.returncode, r.stdout, r.stderr


def main():
    only = sys.argv[1] if len(sys.argv) > 1 else ''
    with tempfile.TemporaryDirectory() as data:
        server = pgserver.get_server(data, cleanup_mode='stop')
        uri = server.get_uri()
        for path in [os.path.join(HERE, 'local_supabase_stub.sql'), *MIGRATIONS, os.path.join(HERE, 'helpers.sql')]:
            rc, _, err = psql(uri, path)
            if rc:
                print(f'SETUP FAILED in {os.path.basename(path)}:\n{err}')
                return 2
        print(f'Applied {len(MIGRATIONS)} migrations.\n')

        failed = 0
        for path in TESTS:
            name = os.path.basename(path)
            if only not in name:
                continue
            rc, out, err = psql(uri, path)
            passed = err.count('pass: ')
            if rc:
                failed += 1
                lines = [l for l in err.splitlines() if 'FAIL' in l or 'ERROR' in l]
                print(f'FAIL  {name}  ({passed} passed before the failure)')
                for l in lines[:3]:
                    print('      ' + l.strip())
            else:
                print(f'ok    {name}  ({passed} checks)')
        print('\n' + ('All test files passed.' if not failed else f'{failed} test file(s) failed.'))
        return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())

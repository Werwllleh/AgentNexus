#!/usr/bin/env python3
import os
import sys
import pty
import fcntl
import termios
import struct
import select
import signal

def set_window_size(fd, pid, cols, rows):
    try:
        winsize = struct.pack('HHHH', rows, cols, 0, 0)
        fcntl.ioctl(fd, termios.TIOCSWINSZ, winsize)
        if pid > 0:
            os.kill(pid, signal.SIGWINCH)
    except Exception:
        pass

def main():
    cols = int(sys.argv[1]) if len(sys.argv) > 1 else 80
    rows = int(sys.argv[2]) if len(sys.argv) > 2 else 24
    cwd = sys.argv[3] if len(sys.argv) > 3 and os.path.isdir(sys.argv[3]) else os.getcwd()
    control_fifo = sys.argv[4] if len(sys.argv) > 4 else None

    # Use pty.fork() to establish controlling tty, setsid, and job control
    pid, master = pty.fork()
    if pid == 0:
        # Child process
        os.chdir(cwd)
        os.environ['TERM'] = 'xterm-256color'
        os.environ['COLORTERM'] = 'truecolor'
        shell = os.environ.get('SHELL', '/bin/bash')
        os.execl(shell, shell, '-i')

    # Parent process
    set_window_size(master, pid, cols, rows)

    fifo_fd = None
    if control_fifo and os.path.exists(control_fifo):
        try:
            # Use O_RDWR | O_NONBLOCK to prevent EOF busy loop when writing end closes
            fifo_fd = os.open(control_fifo, os.O_RDWR | os.O_NONBLOCK)
        except Exception:
            fifo_fd = None

    stdin_fd = sys.stdin.fileno()
    stdout_fd = sys.stdout.fileno()

    read_fds = [master, stdin_fd]
    if fifo_fd is not None:
        read_fds.append(fifo_fd)

    try:
        while True:
            rlist, _, _ = select.select(read_fds, [], [], 0.1)

            # Check if child is still alive
            child_pid, status = os.waitpid(pid, os.WNOHANG)
            if child_pid == pid:
                # Child exited, flush remaining output from master
                try:
                    remaining = os.read(master, 4096)
                    if remaining:
                        os.write(stdout_fd, remaining)
                except Exception:
                    pass
                break

            for fd in rlist:
                if fd == master:
                    try:
                        data = os.read(master, 4096)
                        if not data:
                            return
                        os.write(stdout_fd, data)
                    except OSError:
                        return
                elif fd == stdin_fd:
                    try:
                        data = os.read(stdin_fd, 4096)
                        if not data:
                            return
                        os.write(master, data)
                    except OSError:
                        return
                elif fd == fifo_fd:
                    try:
                        raw = os.read(fifo_fd, 256).decode('utf-8', errors='ignore')
                        if not raw:
                            continue
                        lines = raw.strip().split('\n')
                        for line in lines:
                            if ',' in line:
                                parts = line.split(',')
                                new_cols = int(parts[0].strip())
                                new_rows = int(parts[1].strip())
                                set_window_size(master, pid, new_cols, new_rows)
                    except Exception:
                        pass
    finally:
        try:
            os.close(master)
        except Exception:
            pass
        if fifo_fd is not None:
            try:
                os.close(fifo_fd)
            except Exception:
                pass
        try:
            os.kill(pid, signal.SIGTERM)
        except Exception:
            pass

if __name__ == '__main__':
    main()

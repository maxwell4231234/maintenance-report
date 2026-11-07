/*
 * notime.c —— 受限构建环境适配 shim
 *
 * 某些容器 / 沙箱会拦截 utimensat / futimens / utimes（返回 EPERM「不允许的操作」）。
 * Android Gradle Plugin 复制资源后会调用 Files.setLastModifiedTime 保留时间戳，
 * 于是构建报：
 *   java.nio.file.FileSystemException: .../values/values.xml: 不允许的操作
 *
 * 用 LD_PRELOAD 加载本库，把这些「只改时间戳、不改内容」的调用变成空操作。
 * 不影响任何文件内容，也不影响 APK 正确性（mtime 仅用于增量构建判断）。
 *
 *   gcc -shared -fPIC -O2 -o notime.so notime.c
 *   LD_PRELOAD=/绝对路径/notime.so gradle :app:assembleRelease
 *
 * 正常环境（未拦截时间戳）完全不需要这个库。
 */
int utimensat(int dirfd, const char *pathname, const void *times, int flags) {
    (void)dirfd; (void)pathname; (void)times; (void)flags;
    return 0;
}

int futimens(int fd, const void *times) {
    (void)fd; (void)times;
    return 0;
}

int utimes(const char *path, const void *times) {
    (void)path; (void)times;
    return 0;
}

int lutimes(const char *path, const void *times) {
    (void)path; (void)times;
    return 0;
}

int futimes(int fd, const void *times) {
    (void)fd; (void)times;
    return 0;
}

int futimesat(int dirfd, const char *path, const void *times) {
    (void)dirfd; (void)path; (void)times;
    return 0;
}

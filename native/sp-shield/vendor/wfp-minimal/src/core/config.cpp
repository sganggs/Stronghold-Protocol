#include "wfp/config.hpp"

#include <cstdio>
#include <fstream>
#include <regex>
#include <sstream>
#include <stdexcept>

#if defined(_WIN32)
#include <windows.h>
#else
#include <cerrno>
#include <fcntl.h>
#include <unistd.h>
#endif

namespace wfp {

namespace {

std::string read_file_text(const std::string& path) {
    std::ifstream ifs(path, std::ios::binary);
    if (!ifs) {
        throw std::runtime_error("Failed to open file: " + path);
    }
    std::ostringstream oss;
    oss << ifs.rdbuf();
    return oss.str();
}

bool write_restricted_file(const std::string& path, const std::string& content) {
#if !defined(_WIN32)
    int fd = ::open(path.c_str(), O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0600);
    if (fd < 0) return false;
    size_t off = 0;
    while (off < content.size()) {
        ssize_t w = ::write(fd, content.data() + off, content.size() - off);
        if (w < 0 && errno == EINTR) continue;
        if (w <= 0) {
            ::close(fd);
            return false;
        }
        off += static_cast<size_t>(w);
    }
    ::close(fd);
    return true;
#else
    HANDLE h = CreateFileA(
        path.c_str(),
        GENERIC_WRITE,
        0, // Exclusive lock while writing key/credential material
        nullptr,
        CREATE_ALWAYS,
        FILE_ATTRIBUTE_NORMAL,
        nullptr);
    if (h == INVALID_HANDLE_VALUE) return false;
    size_t off = 0;
    bool ok = true;
    while (off < content.size()) {
        DWORD chunk = static_cast<DWORD>(std::min<size_t>(content.size() - off, 0x7FFFFFFFu));
        DWORD written = 0;
        if (!WriteFile(h, content.data() + off, chunk, &written, nullptr) || written == 0) {
            ok = false;
            break;
        }
        off += written;
    }
    if (ok) FlushFileBuffers(h);
    CloseHandle(h);
    return ok;
#endif
}

} // namespace

ServerKeyConfig ServerKeyConfig::generate() {
    ServerKeyConfig cfg;
    csprng_bytes(cfg.service_key.bytes.data(), cfg.service_key.bytes.size());
    return cfg;
}

ServerKeyConfig ServerKeyConfig::load(const std::string& path) {
    std::string text = read_file_text(path);
    std::smatch m;
    std::regex re(R"re("service_key"\s*:\s*"([0-9a-fA-F]{64})")re");
    if (!std::regex_search(text, m, re)) {
        secure_zero(text.data(), text.size());
        throw std::runtime_error("Missing or invalid service_key in " + path);
    }
    ServerKeyConfig cfg;
    std::string hex = m[1].str();
    secure_zero(text.data(), text.size());
    bool parsed = from_hex(hex, cfg.service_key.bytes.data(), 32);
    secure_zero(hex.data(), hex.size());
    if (!parsed) {
        throw std::runtime_error("Invalid hex service_key in " + path);
    }
    return cfg;
}

bool ServerKeyConfig::save(const std::string& path) const {
    std::string hex = to_hex(service_key.bytes.data(), 32);
    std::string content = "{\n  \"service_key\": \"" + hex + "\"\n}\n";
    secure_zero(hex.data(), hex.size());
    bool ok = write_restricted_file(path, content);
    secure_zero(content.data(), content.size());
    return ok;
}

ClientDerivConfig ClientDerivConfig::issue_for(const ServerKeyConfig& srv, uint64_t client_id) {
    ClientDerivConfig c;
    c.client_id = client_id;
    c.deriv_array = issue_deriv_array(srv.service_key, client_id);
    return c;
}

ClientDerivConfig ClientDerivConfig::load(const std::string& path) {
    std::string text = read_file_text(path);
    ClientDerivConfig cfg;

    std::smatch m_id;
    std::regex re_id(R"re("client_id"\s*:\s*([0-9]+))re");
    if (std::regex_search(text, m_id, re_id)) {
        cfg.client_id = std::stoull(m_id[1].str());
    }

    std::smatch m_arr;
    std::regex re_arr(
        R"re("deriv_array"\s*:\s*\[\s*"([0-9a-fA-F]{16})"\s*,\s*"([0-9a-fA-F]{16})"\s*,\s*"([0-9a-fA-F]{16})"\s*,\s*"([0-9a-fA-F]{16})"\s*\])re");
    if (!std::regex_search(text, m_arr, re_arr)) {
        secure_zero(text.data(), text.size());
        throw std::runtime_error("Missing or invalid deriv_array in " + path);
    }
    for (size_t i = 0; i < 4; ++i) {
        std::string lane = m_arr[1 + i].str();
        cfg.deriv_array[i] = std::stoull(lane, nullptr, 16);
        secure_zero(lane.data(), lane.size());
    }
    secure_zero(text.data(), text.size());
    return cfg;
}

bool ClientDerivConfig::save(const std::string& path) const {
    auto hex_u64 = [](uint64_t v) {
        char buf[17];
        std::snprintf(buf, sizeof(buf), "%016llx", static_cast<unsigned long long>(v));
        std::string s(buf);
        secure_zero(buf, sizeof(buf));
        return s;
    };
    std::string content = "{\n  \"client_id\": " + std::to_string(client_id) + ",\n  \"deriv_array\": [\n"
                          "    \"" + hex_u64(deriv_array[0]) + "\",\n"
                          "    \"" + hex_u64(deriv_array[1]) + "\",\n"
                          "    \"" + hex_u64(deriv_array[2]) + "\",\n"
                          "    \"" + hex_u64(deriv_array[3]) + "\"\n"
                          "  ]\n}\n";
    bool ok = write_restricted_file(path, content);
    secure_zero(content.data(), content.size());
    return ok;
}

} // namespace wfp
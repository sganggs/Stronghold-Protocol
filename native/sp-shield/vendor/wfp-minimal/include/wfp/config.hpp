#pragma once

#include <cstdint>
#include <string>

#include "wfp/crypto.hpp"

namespace wfp {

/// Held exclusively by the server. Never distributed to clients.
struct ServerKeyConfig {
    ServiceKey service_key;

    static ServerKeyConfig generate();
    static ServerKeyConfig load(const std::string& path);
    bool save(const std::string& path) const;
};

/// Held by the client. Contains NO secret key, only client_id and 32-byte DerivArray.
struct ClientDerivConfig {
    uint64_t client_id = 1;
    DerivArray deriv_array{};

    static ClientDerivConfig issue_for(const ServerKeyConfig& srv, uint64_t client_id);
    static ClientDerivConfig load(const std::string& path);
    bool save(const std::string& path) const;
};

} // namespace wfp

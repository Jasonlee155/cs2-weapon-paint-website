CREATE TABLE IF NOT EXISTS `wp_player_skins` (
  `steamid` varchar(18) NOT NULL,
  `weapon_team` int(1) NOT NULL,
  `weapon_defindex` int(6) NOT NULL,
  `weapon_paint_id` int(6) NOT NULL,
  `weapon_wear` float NOT NULL DEFAULT 0.000001,
  `weapon_seed` int(16) NOT NULL DEFAULT 0,
  `weapon_nametag` VARCHAR(128) DEFAULT NULL,
  `weapon_stattrak` tinyint(1) NOT NULL DEFAULT 0,
  `weapon_stattrak_count` int(10) NOT NULL DEFAULT 0,
  `weapon_sticker_0` VARCHAR(128) NOT NULL DEFAULT '0;0;0;0;0;0;0' COMMENT 'id;schema;x;y;wear;scale;rotation',
  `weapon_sticker_1` VARCHAR(128) NOT NULL DEFAULT '0;0;0;0;0;0;0' COMMENT 'id;schema;x;y;wear;scale;rotation',
  `weapon_sticker_2` VARCHAR(128) NOT NULL DEFAULT '0;0;0;0;0;0;0' COMMENT 'id;schema;x;y;wear;scale;rotation',
  `weapon_sticker_3` VARCHAR(128) NOT NULL DEFAULT '0;0;0;0;0;0;0' COMMENT 'id;schema;x;y;wear;scale;rotation',
  `weapon_sticker_4` VARCHAR(128) NOT NULL DEFAULT '0;0;0;0;0;0;0' COMMENT 'id;schema;x;y;wear;scale;rotation',
  `weapon_keychain` VARCHAR(128) NOT NULL DEFAULT '0;0;0;0;0' COMMENT 'id;x;y;z;seed',
  UNIQUE (`steamid`, `weapon_team`, `weapon_defindex`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `wp_player_knife` (
  `steamid` varchar(18) NOT NULL,
  `weapon_team` int(1) NOT NULL,
  `knife` varchar(64) NOT NULL,
  UNIQUE (`steamid`, `weapon_team`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `wp_player_gloves` (
  `steamid` varchar(18) NOT NULL,
  `weapon_team` int(1) NOT NULL,
  `weapon_defindex` int(11) NOT NULL,
  UNIQUE (`steamid`, `weapon_team`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `wp_player_agents` (
  `steamid` varchar(18) NOT NULL,
  `agent_ct` varchar(64) DEFAULT NULL,
  `agent_t` varchar(64) DEFAULT NULL,
  UNIQUE (`steamid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `wp_player_music` (
  `steamid` varchar(64) NOT NULL,
  `weapon_team` int(1) NOT NULL,
  `music_id` int(11) NOT NULL,
  UNIQUE (`steamid`, `weapon_team`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `wp_player_pins` (
  `steamid` varchar(64) NOT NULL,
  `weapon_team` int(1) NOT NULL,
  `id` int(11) NOT NULL,
  UNIQUE (`steamid`, `weapon_team`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `wp_users_data` (
  `steamid` varchar(18) NOT NULL,
  `personaname` varchar(128) DEFAULT NULL,
  `profileurl` varchar(255) DEFAULT NULL,
  `avatar` varchar(255) DEFAULT NULL,
  `avatarmedium` varchar(255) DEFAULT NULL,
  `avatarfull` varchar(255) DEFAULT NULL,
  `realname` varchar(128) DEFAULT NULL,
  `loccountrycode` varchar(8) DEFAULT NULL,
  `locstatecode` varchar(16) DEFAULT NULL,
  `loccityid` int DEFAULT NULL,
  `persona_state` tinyint DEFAULT NULL,
  `communityvisibilitystate` tinyint DEFAULT NULL,
  `profilestate` tinyint DEFAULT NULL,
  `timecreated` int unsigned DEFAULT NULL,
  `lastlogoff` int unsigned DEFAULT NULL,
  `primaryclanid` varchar(32) DEFAULT NULL,
  `gameextrainfo` varchar(128) DEFAULT NULL,
  `gameid` varchar(32) DEFAULT NULL,
  `first_login_at` datetime DEFAULT NULL,
  `last_login_at` datetime DEFAULT NULL,
  `login_count` int unsigned NOT NULL DEFAULT 0,
  `last_ip` varchar(45) DEFAULT NULL,
  `last_user_agent` varchar(512) DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL,
  PRIMARY KEY (`steamid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `wp_saved_loadouts` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `steamid` varchar(18) NOT NULL,
  `name` varchar(48) NOT NULL,
  `scope` varchar(8) NOT NULL COMMENT 'team|both',
  `weapon_team` tinyint DEFAULT NULL COMMENT '2=T 3=CT, NULL when both',
  `is_public` tinyint(1) NOT NULL DEFAULT 0,
  `thumb_url` varchar(512) NOT NULL,
  `thumb_defindex` int DEFAULT NULL,
  `thumb_paint_id` int DEFAULT NULL,
  `payload` json NOT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_steamid_name` (`steamid`, `name`),
  KEY `idx_steamid_scope` (`steamid`, `scope`, `weapon_team`),
  KEY `idx_public_updated` (`is_public`, `updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `qr_login_sessions` (
  `session_id` varchar(64) NOT NULL,
  `token_hash` char(64) NOT NULL,
  `steam_id` varchar(18) NOT NULL,
  `expires_at` datetime NOT NULL,
  `consumed_at` datetime DEFAULT NULL,
  PRIMARY KEY (`session_id`),
  UNIQUE KEY `uq_qr_token_hash` (`token_hash`),
  KEY `idx_qr_expires` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

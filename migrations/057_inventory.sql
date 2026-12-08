-- IT Inventory (Phase 1): catalog items, trackable assets, assignment/movement history.

CREATE TABLE IF NOT EXISTS `inventory_items` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `sku` varchar(64) NOT NULL,
  `name` varchar(255) NOT NULL,
  `category` varchar(80) NOT NULL DEFAULT 'Hardware',
  `brand` varchar(120) DEFAULT NULL,
  `model` varchar(120) DEFAULT NULL,
  `description` varchar(500) DEFAULT NULL,
  `unit` varchar(20) NOT NULL DEFAULT 'pcs',
  `track_serial` tinyint(1) NOT NULL DEFAULT 1,
  `reorder_level` int(11) NOT NULL DEFAULT 0,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_by_employee_id` int(11) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_inventory_items_sku` (`sku`),
  KEY `idx_inventory_items_category` (`category`),
  KEY `idx_inventory_items_active` (`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `inventory_assets` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `item_id` int(11) NOT NULL,
  `asset_tag` varchar(64) NOT NULL,
  `serial_number` varchar(120) DEFAULT NULL,
  `status` varchar(24) NOT NULL DEFAULT 'in_stock',
  `location` varchar(160) DEFAULT NULL,
  `notes` varchar(500) DEFAULT NULL,
  `purchase_date` date DEFAULT NULL,
  `purchase_cost` decimal(12,2) DEFAULT NULL,
  `assigned_employee_id` int(11) DEFAULT NULL,
  `assigned_at` datetime DEFAULT NULL,
  `created_by_employee_id` int(11) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_inventory_assets_tag` (`asset_tag`),
  KEY `idx_inventory_assets_item` (`item_id`),
  KEY `idx_inventory_assets_status` (`status`),
  KEY `idx_inventory_assets_assignee` (`assigned_employee_id`),
  KEY `idx_inventory_assets_serial` (`serial_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `inventory_movements` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `item_id` int(11) NOT NULL,
  `asset_id` int(11) DEFAULT NULL,
  `movement_type` varchar(24) NOT NULL,
  `from_status` varchar(24) DEFAULT NULL,
  `to_status` varchar(24) DEFAULT NULL,
  `employee_id` int(11) DEFAULT NULL,
  `actor_employee_id` int(11) DEFAULT NULL,
  `qty` int(11) NOT NULL DEFAULT 1,
  `notes` varchar(500) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_inventory_movements_item` (`item_id`),
  KEY `idx_inventory_movements_asset` (`asset_id`),
  KEY `idx_inventory_movements_employee` (`employee_id`),
  KEY `idx_inventory_movements_type` (`movement_type`),
  KEY `idx_inventory_movements_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

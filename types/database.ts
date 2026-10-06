// 이 파일은 Supabase 스키마에서 생성됩니다. 직접 수정하지 마세요.
// 재생성: supabase gen types typescript --project-id mjawogjncaxksgjrxput > types/database.ts

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      access_requests: {
        Row: {
          expires_at: string | null
          id: string
          purpose: string
          requested_at: string
          requester_id: string
          resolved_at: string | null
          scope: Json
          status: Database["public"]["Enums"]["access_request_status"]
          target_company_id: string
        }
        Insert: {
          expires_at?: string | null
          id?: string
          purpose: string
          requested_at?: string
          requester_id: string
          resolved_at?: string | null
          scope: Json
          status?: Database["public"]["Enums"]["access_request_status"]
          target_company_id: string
        }
        Update: {
          expires_at?: string | null
          id?: string
          purpose?: string
          requested_at?: string
          requester_id?: string
          resolved_at?: string | null
          scope?: Json
          status?: Database["public"]["Enums"]["access_request_status"]
          target_company_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "access_requests_requester_id_fkey"
            columns: ["requester_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "access_requests_target_company_id_fkey"
            columns: ["target_company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: Database["public"]["Enums"]["audit_action"]
          actor_company_id: string | null
          actor_id: string | null
          id: number
          ip_address: unknown
          metadata: Json
          target_company_id: string | null
          target_id: string | null
          target_resource: string
          timestamp: string
          user_agent: string | null
        }
        Insert: {
          action: Database["public"]["Enums"]["audit_action"]
          actor_company_id?: string | null
          actor_id?: string | null
          id?: never
          ip_address?: unknown
          metadata?: Json
          target_company_id?: string | null
          target_id?: string | null
          target_resource: string
          timestamp?: string
          user_agent?: string | null
        }
        Update: {
          action?: Database["public"]["Enums"]["audit_action"]
          actor_company_id?: string | null
          actor_id?: string | null
          id?: never
          ip_address?: unknown
          metadata?: Json
          target_company_id?: string | null
          target_id?: string | null
          target_resource?: string
          timestamp?: string
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_actor_company_id_fkey"
            columns: ["actor_company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_logs_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_logs_target_company_id_fkey"
            columns: ["target_company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      business_verification_attempts: {
        Row: {
          attempted_at: string
          attempted_by: string
          business_registration_number: string
          detail: string | null
          id: number
          outcome: Database["public"]["Enums"]["business_verification_outcome"]
        }
        Insert: {
          attempted_at?: string
          attempted_by: string
          business_registration_number: string
          detail?: string | null
          id?: never
          outcome: Database["public"]["Enums"]["business_verification_outcome"]
        }
        Update: {
          attempted_at?: string
          attempted_by?: string
          business_registration_number?: string
          detail?: string | null
          id?: never
          outcome?: Database["public"]["Enums"]["business_verification_outcome"]
        }
        Relationships: []
      }
      companies: {
        Row: {
          address: string | null
          business_registration_number: string
          business_start_date: string | null
          business_verified_at: string | null
          company_type: Database["public"]["Enums"]["company_type"]
          created_at: string
          encryption_salt: string | null
          id: string
          industry: string | null
          name: string
          public_key_jwk: Json | null
          public_key_registered_at: string | null
          representative_name: string
          tier: number | null
        }
        Insert: {
          address?: string | null
          business_registration_number: string
          business_start_date?: string | null
          business_verified_at?: string | null
          company_type: Database["public"]["Enums"]["company_type"]
          created_at?: string
          encryption_salt?: string | null
          id?: string
          industry?: string | null
          name: string
          public_key_jwk?: Json | null
          public_key_registered_at?: string | null
          representative_name: string
          tier?: number | null
        }
        Update: {
          address?: string | null
          business_registration_number?: string
          business_start_date?: string | null
          business_verified_at?: string | null
          company_type?: Database["public"]["Enums"]["company_type"]
          created_at?: string
          encryption_salt?: string | null
          id?: string
          industry?: string | null
          name?: string
          public_key_jwk?: Json | null
          public_key_registered_at?: string | null
          representative_name?: string
          tier?: number | null
        }
        Relationships: []
      }
      data_hashes: {
        Row: {
          company_id: string
          created_at: string
          created_by: string
          data_type: Database["public"]["Enums"]["hash_data_type"]
          hash_algorithm: string
          hash_value: string
          id: string
          source_id: string
          source_type: Database["public"]["Enums"]["hash_source_type"]
          storage_path: string | null
        }
        Insert: {
          company_id: string
          created_at?: string
          created_by: string
          data_type: Database["public"]["Enums"]["hash_data_type"]
          hash_algorithm?: string
          hash_value: string
          id?: string
          source_id: string
          source_type: Database["public"]["Enums"]["hash_source_type"]
          storage_path?: string | null
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string
          data_type?: Database["public"]["Enums"]["hash_data_type"]
          hash_algorithm?: string
          hash_value?: string
          id?: string
          source_id?: string
          source_type?: Database["public"]["Enums"]["hash_source_type"]
          storage_path?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "data_hashes_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "data_hashes_created_by_fk"
            columns: ["company_id", "created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["company_id", "id"]
          },
        ]
      }
      delivery_confirmations: {
        Row: {
          confirmation_method: Database["public"]["Enums"]["confirmation_method"]
          confirmed_at: string | null
          confirming_company_id: string
          created_at: string
          dispute_reason: string | null
          id: string
          inventory_transaction_id: string
          status: Database["public"]["Enums"]["confirmation_status"]
        }
        Insert: {
          confirmation_method?: Database["public"]["Enums"]["confirmation_method"]
          confirmed_at?: string | null
          confirming_company_id: string
          created_at?: string
          dispute_reason?: string | null
          id?: string
          inventory_transaction_id: string
          status?: Database["public"]["Enums"]["confirmation_status"]
        }
        Update: {
          confirmation_method?: Database["public"]["Enums"]["confirmation_method"]
          confirmed_at?: string | null
          confirming_company_id?: string
          created_at?: string
          dispute_reason?: string | null
          id?: string
          inventory_transaction_id?: string
          status?: Database["public"]["Enums"]["confirmation_status"]
        }
        Relationships: [
          {
            foreignKeyName: "delivery_confirmations_confirming_company_id_fkey"
            columns: ["confirming_company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "delivery_confirmations_inventory_transaction_id_fkey"
            columns: ["inventory_transaction_id"]
            isOneToOne: true
            referencedRelation: "inventory_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      evidence_transfers: {
        Row: {
          access_request_id: string
          byte_size: number
          created_at: string
          created_by: string
          data_hash_id: string
          id: string
          iv: string
          recipient_company_id: string
          recipient_key_registered_at: string
          sender_company_id: string
          storage_path: string
          verification_hash: string | null
          verification_matched: boolean | null
          verified_at: string | null
          wrapped_key: string
        }
        Insert: {
          access_request_id: string
          byte_size: number
          created_at?: string
          created_by: string
          data_hash_id: string
          id?: string
          iv: string
          recipient_company_id: string
          recipient_key_registered_at: string
          sender_company_id: string
          storage_path: string
          verification_hash?: string | null
          verification_matched?: boolean | null
          verified_at?: string | null
          wrapped_key: string
        }
        Update: {
          access_request_id?: string
          byte_size?: number
          created_at?: string
          created_by?: string
          data_hash_id?: string
          id?: string
          iv?: string
          recipient_company_id?: string
          recipient_key_registered_at?: string
          sender_company_id?: string
          storage_path?: string
          verification_hash?: string | null
          verification_matched?: boolean | null
          verified_at?: string | null
          wrapped_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "evidence_transfers_access_request_id_fkey"
            columns: ["access_request_id"]
            isOneToOne: false
            referencedRelation: "access_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evidence_transfers_data_hash_id_fkey"
            columns: ["data_hash_id"]
            isOneToOne: false
            referencedRelation: "data_hashes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evidence_transfers_recipient_company_id_fkey"
            columns: ["recipient_company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evidence_transfers_sender_company_id_fkey"
            columns: ["sender_company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evidence_transfers_sender_fk"
            columns: ["sender_company_id", "created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["company_id", "id"]
          },
        ]
      }
      inventory_transactions: {
        Row: {
          amount: number | null
          company_id: string
          created_at: string
          created_by: string
          id: string
          item_id: string
          lot_number: string | null
          partner_id: string | null
          purchase_order_no: string | null
          quantity: number
          statement_no: string | null
          tax_invoice_linked: boolean
          tax_invoice_no: string | null
          transaction_date: string
          transaction_type: Database["public"]["Enums"]["transaction_type"]
          unit_price: number
          warehouse: string | null
        }
        Insert: {
          amount?: number | null
          company_id: string
          created_at?: string
          created_by: string
          id?: string
          item_id: string
          lot_number?: string | null
          partner_id?: string | null
          purchase_order_no?: string | null
          quantity: number
          statement_no?: string | null
          tax_invoice_linked?: boolean
          tax_invoice_no?: string | null
          transaction_date: string
          transaction_type: Database["public"]["Enums"]["transaction_type"]
          unit_price?: number
          warehouse?: string | null
        }
        Update: {
          amount?: number | null
          company_id?: string
          created_at?: string
          created_by?: string
          id?: string
          item_id?: string
          lot_number?: string | null
          partner_id?: string | null
          purchase_order_no?: string | null
          quantity?: number
          statement_no?: string | null
          tax_invoice_linked?: boolean
          tax_invoice_no?: string | null
          transaction_date?: string
          transaction_type?: Database["public"]["Enums"]["transaction_type"]
          unit_price?: number
          warehouse?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_transactions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_transactions_created_by_fk"
            columns: ["company_id", "created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["company_id", "id"]
          },
          {
            foreignKeyName: "inventory_transactions_item_fk"
            columns: ["company_id", "item_id"]
            isOneToOne: false
            referencedRelation: "inventory_balances"
            referencedColumns: ["company_id", "item_id"]
          },
          {
            foreignKeyName: "inventory_transactions_item_fk"
            columns: ["company_id", "item_id"]
            isOneToOne: false
            referencedRelation: "items"
            referencedColumns: ["company_id", "id"]
          },
          {
            foreignKeyName: "inventory_transactions_partner_fk"
            columns: ["company_id", "partner_id"]
            isOneToOne: false
            referencedRelation: "partners"
            referencedColumns: ["company_id", "id"]
          },
        ]
      }
      items: {
        Row: {
          company_id: string
          created_at: string
          id: string
          item_code: string
          item_type: Database["public"]["Enums"]["item_type"]
          name: string
          safety_stock: number
          spec: string | null
          unit: string
        }
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          item_code: string
          item_type: Database["public"]["Enums"]["item_type"]
          name: string
          safety_stock?: number
          spec?: string | null
          unit?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          item_code?: string
          item_type?: Database["public"]["Enums"]["item_type"]
          name?: string
          safety_stock?: number
          spec?: string | null
          unit?: string
        }
        Relationships: [
          {
            foreignKeyName: "items_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_outbox: {
        Row: {
          attempts: number
          body_text: string
          created_at: string
          dedupe_key: string | null
          error: string | null
          id: number
          last_attempt_at: string | null
          response_status: number | null
          kind: Database["public"]["Enums"]["notification_kind"]
          net_request_id: number | null
          sent_at: string | null
          status: Database["public"]["Enums"]["notification_status"]
          subject: string
          target_company_id: string | null
          to_email: string
        }
        Insert: {
          attempts?: number
          body_text: string
          created_at?: string
          dedupe_key?: string | null
          error?: string | null
          id?: never
          last_attempt_at?: string | null
          response_status?: number | null
          kind: Database["public"]["Enums"]["notification_kind"]
          net_request_id?: number | null
          sent_at?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          subject: string
          target_company_id?: string | null
          to_email: string
        }
        Update: {
          attempts?: number
          body_text?: string
          created_at?: string
          dedupe_key?: string | null
          error?: string | null
          id?: never
          last_attempt_at?: string | null
          response_status?: number | null
          kind?: Database["public"]["Enums"]["notification_kind"]
          net_request_id?: number | null
          sent_at?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          subject?: string
          target_company_id?: string | null
          to_email?: string
        }
        Relationships: []
      }
      partners: {
        Row: {
          address: string | null
          business_registration_number: string | null
          company_id: string
          contact_email: string | null
          contact_name: string | null
          contact_phone: string | null
          created_at: string
          id: string
          industry: string | null
          name: string
          partner_company_id: string | null
          partner_type: Database["public"]["Enums"]["partner_type"]
          payment_method: Database["public"]["Enums"]["payment_method"]
          payment_term_days: number
          representative_name: string | null
          verification_status: Database["public"]["Enums"]["verification_status"]
          verified_at: string | null
        }
        Insert: {
          address?: string | null
          business_registration_number?: string | null
          company_id: string
          contact_email?: string | null
          contact_name?: string | null
          contact_phone?: string | null
          created_at?: string
          id?: string
          industry?: string | null
          name: string
          partner_company_id?: string | null
          partner_type: Database["public"]["Enums"]["partner_type"]
          payment_method?: Database["public"]["Enums"]["payment_method"]
          payment_term_days?: number
          representative_name?: string | null
          verification_status?: Database["public"]["Enums"]["verification_status"]
          verified_at?: string | null
        }
        Update: {
          address?: string | null
          business_registration_number?: string | null
          company_id?: string
          contact_email?: string | null
          contact_name?: string | null
          contact_phone?: string | null
          created_at?: string
          id?: string
          industry?: string | null
          name?: string
          partner_company_id?: string | null
          partner_type?: Database["public"]["Enums"]["partner_type"]
          payment_method?: Database["public"]["Enums"]["payment_method"]
          payment_term_days?: number
          representative_name?: string | null
          verification_status?: Database["public"]["Enums"]["verification_status"]
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "partners_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "partners_partner_company_id_fkey"
            columns: ["partner_company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      user_invitations: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          company_id: string
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string
          revoked_at: string | null
          role: Database["public"]["Enums"]["user_role"]
        }
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          company_id: string
          created_at?: string
          email: string
          expires_at?: string
          id?: string
          invited_by: string
          revoked_at?: string | null
          role?: Database["public"]["Enums"]["user_role"]
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          company_id?: string
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          invited_by?: string
          revoked_at?: string | null
          role?: Database["public"]["Enums"]["user_role"]
        }
        Relationships: [
          {
            foreignKeyName: "user_invitations_accepted_by_fkey"
            columns: ["accepted_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_invitations_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_invitations_invited_by_fk"
            columns: ["company_id", "invited_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["company_id", "id"]
          },
        ]
      }
      tax_invoice_matches: {
        Row: {
          company_id: string
          id: string
          inventory_transaction_id: string
          matched_at: string
          tax_invoice_id: string
        }
        Insert: {
          company_id: string
          id?: string
          inventory_transaction_id: string
          matched_at?: string
          tax_invoice_id: string
        }
        Update: {
          company_id?: string
          id?: string
          inventory_transaction_id?: string
          matched_at?: string
          tax_invoice_id?: string
        }
        Relationships: []
      }
      tax_invoices: {
        Row: {
          buyer_business_number: string
          company_id: string
          created_at: string
          id: string
          issue_date: string
          matched_at: string | null
          nts_approval_number: string
          registered_by: string | null
          role: Database["public"]["Enums"]["tax_invoice_role"]
          supplier_business_number: string
          supply_amount: number
          tax_amount: number
          total_amount: number | null
        }
        Insert: {
          buyer_business_number: string
          company_id: string
          created_at?: string
          id?: string
          issue_date: string
          matched_at?: string | null
          nts_approval_number: string
          registered_by?: string | null
          role: Database["public"]["Enums"]["tax_invoice_role"]
          supplier_business_number: string
          supply_amount: number
          tax_amount?: number
          total_amount?: never
        }
        Update: {
          buyer_business_number?: string
          company_id?: string
          created_at?: string
          id?: string
          issue_date?: string
          matched_at?: string | null
          nts_approval_number?: string
          registered_by?: string | null
          role?: Database["public"]["Enums"]["tax_invoice_role"]
          supplier_business_number?: string
          supply_amount?: number
          tax_amount?: number
          total_amount?: never
        }
        Relationships: []
      }
      users: {
        Row: {
          is_active: boolean
          company_id: string
          created_at: string
          email: string
          id: string
          name: string
          role: Database["public"]["Enums"]["user_role"]
        }
        Insert: {
          is_active?: boolean
          company_id: string
          created_at?: string
          email: string
          id: string
          name: string
          role?: Database["public"]["Enums"]["user_role"]
        }
        Update: {
          is_active?: boolean
          company_id?: string
          created_at?: string
          email?: string
          id?: string
          name?: string
          role?: Database["public"]["Enums"]["user_role"]
        }
        Relationships: [
          {
            foreignKeyName: "users_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      inventory_balances: {
        Row: {
          below_safety_stock: boolean | null
          company_id: string | null
          item_code: string | null
          item_id: string | null
          item_name: string | null
          item_type: Database["public"]["Enums"]["item_type"] | null
          last_transaction_date: string | null
          quantity_on_hand: number | null
          safety_stock: number | null
          spec: string | null
          total_inbound_quantity: number | null
          total_outbound_amount: number | null
          total_outbound_quantity: number | null
          unit: string | null
        }
        Relationships: [
          {
            foreignKeyName: "items_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      receivable_summary: {
        Row: {
          company_id: string | null
          confirmed_amount: number | null
          confirmed_count: number | null
          delivery_count: number | null
          disputed_amount: number | null
          disputed_count: number | null
          last_delivery_date: string | null
          pending_amount: number | null
          pending_count: number | null
          total_amount: number | null
          unconfirmable_amount: number | null
          unconfirmable_count: number | null
          tax_invoice_confirmed_amount: number | null
          tax_invoice_confirmed_count: number | null
          tax_invoiced_only_amount: number | null
          tax_invoiced_only_count: number | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_transactions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      unconfirmed_deliveries: {
        Row: {
          company_id: string | null
          delivery_count: number | null
          earliest_date: string | null
          latest_date: string | null
          partner_id: string | null
          total_amount: number | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_transactions_partner_fk"
            columns: ["company_id", "partner_id"]
            isOneToOne: false
            referencedRelation: "partners"
            referencedColumns: ["company_id", "id"]
          },
        ]
      }
    }
    Functions: {
      bootstrap_platform_admin: {
        Args: { p_display_name: string; p_user_id: string }
        Returns: Json
      }
      platform_admin_console: { Args: Record<PropertyKey, never>; Returns: Json }
      platform_admin_dashboard: { Args: Record<PropertyKey, never>; Returns: Json }
      platform_admin_live: { Args: Record<PropertyKey, never>; Returns: Json }
      platform_admin_member_directory: { Args: { p_company_type: string | null; p_status: string | null; p_page: number }; Returns: Json }
      platform_admin_reveal_member: { Args: { p_user_id: string; p_reason_code: string; p_reference: string; p_confirmed: boolean }; Returns: Json }
      platform_ops_account_recovery: {
        Args: { p_user_id: string; p_incident_reference: string; p_factors_removed: number; p_password_reset_sent: boolean; p_apply: boolean }
        Returns: Json
      }
      platform_admin_set_lockdown: {
        Args: { p_active: boolean; p_reason_code: string; p_incident_reference: string; p_notice: string | null; p_revoke_sessions: boolean; p_confirmed: boolean }
        Returns: Json
      }
      platform_admin_incident_lookup: { Args: { p_kind: string; p_value: string; p_incident_reference: string }; Returns: Json }
      platform_admin_publish_notice: {
        Args: { p_message: string; p_tone: string; p_ends_at: string | null; p_confirmed: boolean }
        Returns: Json
      }
      platform_admin_clear_notice: { Args: { p_confirmed: boolean }; Returns: Json }
      platform_notice: { Args: Record<PropertyKey, never>; Returns: Json }
      record_site_visit: { Args: { p_page_group: string; p_fingerprint: string }; Returns: undefined }
      platform_admin_active_incidents: { Args: Record<PropertyKey, never>; Returns: Json }
      platform_admin_incident_target: {
        Args: {
          p_business_registration_number: string
          p_incident_reference: string
        }
        Returns: Json
      }
      platform_admin_incident_history: {
        Args: { p_company_id: string; p_incident_reference: string }
        Returns: Json
      }
      platform_admin_block_user_sessions: {
        Args: { p_user_id: string; p_reason_code: string; p_incident_reference: string; p_confirmed: boolean }
        Returns: Json
      }
      platform_admin_overview: { Args: Record<PropertyKey, never>; Returns: Json }
      platform_admin_review_institution: {
        Args: {
          p_company_id: string
          p_decision: string
          p_review_reference: string
        }
        Returns: Json
      }
      platform_admin_session: { Args: Record<PropertyKey, never>; Returns: Json }
      platform_admin_set_active: {
        Args: { p_active: boolean; p_user_id: string }
        Returns: Json
      }
      platform_admin_set_company_hold: {
        Args: {
          p_company_id: string
          p_confirmed: boolean
          p_hold_active: boolean
          p_incident_reference: string
          p_reason_code: string
        }
        Returns: Json
      }
      platform_admin_set_customer_user_active: {
        Args: {
          p_active: boolean
          p_confirmed: boolean
          p_incident_reference: string
          p_reason_code: string
          p_user_id: string
        }
        Returns: Json
      }
      security_profile: { Args: Record<PropertyKey, never>; Returns: Json }
      security_session: { Args: Record<PropertyKey, never>; Returns: Json }
      security_session_touch: { Args: Record<PropertyKey, never>; Returns: Json }
      secure_workspace: { Args: { p_operation: string; p_payload?: Json }; Returns: Json }
      accept_invitation: {
        Args: {
          p_invitation_id: string
          p_ip_address?: unknown
          p_user_agent?: string
          p_user_name: string
        }
        Returns: {
          company_id: string
          created_at: string
          email: string
          id: string
          name: string
          role: Database["public"]["Enums"]["user_role"]
        }
        SetofOptions: {
          from: "*"
          to: "users"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      get_my_invitations: {
        Args: never
        Returns: {
          company_id: string
          company_name: string
          company_type: Database["public"]["Enums"]["company_type"]
          expires_at: string
          invitation_id: string
          invited_at: string
          role: Database["public"]["Enums"]["user_role"]
        }[]
      }
      list_company_invitations: {
        Args: never
        Returns: {
          created_at: string
          email: string
          expires_at: string
          id: string
          role: Database["public"]["Enums"]["user_role"]
          status: string
        }[]
      }
      invite_user: {
        Args: {
          p_email: string
          p_ip_address?: unknown
          p_role?: Database["public"]["Enums"]["user_role"]
          p_user_agent?: string
        }
        Returns: {
          accepted_at: string | null
          accepted_by: string | null
          company_id: string
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string
          revoked_at: string | null
          role: Database["public"]["Enums"]["user_role"]
        }
        SetofOptions: {
          from: "*"
          to: "user_invitations"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      revoke_invitation: {
        Args: { p_invitation_id: string; p_ip_address?: unknown; p_user_agent?: string }
        Returns: {
          accepted_at: string | null
          accepted_by: string | null
          company_id: string
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string
          revoked_at: string | null
          role: Database["public"]["Enums"]["user_role"]
        }
        SetofOptions: {
          from: "*"
          to: "user_invitations"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      notification_delivery_enabled: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      record_business_verification_attempt: {
        Args: {
          p_business_registration_number: string
          p_business_start_date?: string
          p_detail?: string
          p_outcome: Database["public"]["Enums"]["business_verification_outcome"]
          p_representative_name?: string
          p_verification_expires_at?: string
          p_verification_token?: string
        }
        Returns: number
      }
      bootstrap_company_and_owner: {
        Args: {
          p_address?: string
          p_business_registration_number: string
          p_business_start_date: string
          p_company_type: Database["public"]["Enums"]["company_type"]
          p_industry?: string
          p_name: string
          p_representative_name: string
          p_tier?: number
          p_user_name: string
          p_verification_expires_at: string
          p_verification_token: string
        }
        Returns: {
          address: string | null
          business_registration_number: string
          business_start_date: string | null
          business_verified_at: string | null
          company_type: Database["public"]["Enums"]["company_type"]
          created_at: string
          encryption_salt: string | null
          id: string
          industry: string | null
          name: string
          public_key_jwk: Json | null
          public_key_registered_at: string | null
          representative_name: string
          tier: number | null
        }
        SetofOptions: {
          from: "*"
          to: "companies"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      confirm_delivery: {
        Args: {
          p_confirmation_id: string
          p_decision: string
          p_dispute_reason?: string
          p_ip_address?: unknown
          p_user_agent?: string
        }
        Returns: {
          confirmation_method: Database["public"]["Enums"]["confirmation_method"]
          confirmed_at: string | null
          confirming_company_id: string
          created_at: string
          dispute_reason: string | null
          id: string
          inventory_transaction_id: string
          status: Database["public"]["Enums"]["confirmation_status"]
        }
        SetofOptions: {
          from: "*"
          to: "delivery_confirmations"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      expire_access_requests: { Args: never; Returns: number }
      get_approved_evidence: {
        Args: {
          p_access_request_id: string
          p_ip_address?: unknown
          p_user_agent?: string
        }
        Returns: {
          amount: number
          confirmation_status: Database["public"]["Enums"]["confirmation_status"]
          confirmed_at: string
          debtor_business_registration_number: string
          debtor_name: string
          due_date: string
          evidence_hash_count: number
          inventory_transaction_id: string
          payment_method: Database["public"]["Enums"]["payment_method"]
          payment_term_days: number
          purchase_order_no: string
          statement_no: string
          tax_invoice_linked: boolean
          tax_invoice_no: string
          transaction_date: string
        }[]
      }
      lookup_company_by_business_number: {
        Args: { p_business_registration_number: string }
        Returns: {
          company_type: Database["public"]["Enums"]["company_type"]
          id: string
          name: string
          tier: number
        }[]
      }
      record_inbound_transaction: {
        Args: {
          p_ip_address?: unknown
          p_item_id: string
          p_lot_number?: string
          p_partner_id: string
          p_purchase_order_no?: string
          p_quantity: number
          p_statement_no?: string
          p_tax_invoice_no?: string
          p_transaction_date: string
          p_unit_price: number
          p_user_agent?: string
          p_warehouse?: string
        }
        Returns: {
          amount: number | null
          company_id: string
          created_at: string
          created_by: string
          id: string
          item_id: string
          lot_number: string | null
          partner_id: string | null
          purchase_order_no: string | null
          quantity: number
          statement_no: string | null
          tax_invoice_linked: boolean
          tax_invoice_no: string | null
          transaction_date: string
          transaction_type: Database["public"]["Enums"]["transaction_type"]
          unit_price: number
          warehouse: string | null
        }
        SetofOptions: {
          from: "*"
          to: "inventory_transactions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      record_outbound_transaction: {
        Args: {
          p_ip_address?: unknown
          p_item_id: string
          p_lot_number?: string
          p_partner_id: string
          p_purchase_order_no?: string
          p_quantity: number
          p_statement_no?: string
          p_tax_invoice_no?: string
          p_transaction_date: string
          p_unit_price: number
          p_user_agent?: string
          p_warehouse?: string
        }
        Returns: {
          amount: number | null
          company_id: string
          created_at: string
          created_by: string
          id: string
          item_id: string
          lot_number: string | null
          partner_id: string | null
          purchase_order_no: string | null
          quantity: number
          statement_no: string | null
          tax_invoice_linked: boolean
          tax_invoice_no: string | null
          transaction_date: string
          transaction_type: Database["public"]["Enums"]["transaction_type"]
          unit_price: number
          warehouse: string | null
        }
        SetofOptions: {
          from: "*"
          to: "inventory_transactions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      register_tax_invoice: {
        Args: {
          p_buyer_business_number: string
          p_ip_address?: unknown
          p_issue_date: string
          p_nts_approval_number: string
          p_role: Database["public"]["Enums"]["tax_invoice_role"]
          p_supplier_business_number: string
          p_supply_amount: number
          p_tax_amount?: number
          p_user_agent?: string
        }
        Returns: {
          buyer_business_number: string
          company_id: string
          created_at: string
          id: string
          issue_date: string
          matched_at: string | null
          nts_approval_number: string
          registered_by: string | null
          role: Database["public"]["Enums"]["tax_invoice_role"]
          supplier_business_number: string
          supply_amount: number
          tax_amount: number
          total_amount: number | null
        }[]
      }
      register_data_hash: {
        Args: {
          p_data_type: Database["public"]["Enums"]["hash_data_type"]
          p_hash_value: string
          p_ip_address?: unknown
          p_source_id: string
          p_source_type: Database["public"]["Enums"]["hash_source_type"]
          p_storage_path?: string
          p_user_agent?: string
        }
        Returns: {
          company_id: string
          created_at: string
          created_by: string
          data_type: Database["public"]["Enums"]["hash_data_type"]
          hash_algorithm: string
          hash_value: string
          id: string
          source_id: string
          source_type: Database["public"]["Enums"]["hash_source_type"]
          storage_path: string | null
        }
        SetofOptions: {
          from: "*"
          to: "data_hashes"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      request_data_access: {
        Args: {
          p_ip_address?: unknown
          p_purpose: string
          p_target_company_id: string
          p_transaction_ids: string[]
          p_user_agent?: string
        }
        Returns: {
          expires_at: string | null
          id: string
          purpose: string
          requested_at: string
          requester_id: string
          resolved_at: string | null
          scope: Json
          status: Database["public"]["Enums"]["access_request_status"]
          target_company_id: string
        }
        SetofOptions: {
          from: "*"
          to: "access_requests"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      request_delivery_confirmations: {
        Args: { p_ip_address?: unknown; p_partner_id: string; p_user_agent?: string }
        Returns: number
      }
      request_partner_verification: {
        Args: {
          p_ip_address?: unknown
          p_partner_id: string
          p_user_agent?: string
        }
        Returns: {
          address: string | null
          business_registration_number: string | null
          company_id: string
          contact_email: string | null
          contact_name: string | null
          contact_phone: string | null
          created_at: string
          id: string
          industry: string | null
          name: string
          partner_company_id: string | null
          partner_type: Database["public"]["Enums"]["partner_type"]
          payment_method: Database["public"]["Enums"]["payment_method"]
          payment_term_days: number
          representative_name: string | null
          verification_status: Database["public"]["Enums"]["verification_status"]
          verified_at: string | null
        }
        SetofOptions: {
          from: "*"
          to: "partners"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      resolve_data_access: {
        Args: {
          p_access_request_id: string
          p_decision: string
          p_expires_in_hours?: number
          p_ip_address?: unknown
          p_user_agent?: string
        }
        Returns: {
          expires_at: string | null
          id: string
          purpose: string
          requested_at: string
          requester_id: string
          resolved_at: string | null
          scope: Json
          status: Database["public"]["Enums"]["access_request_status"]
          target_company_id: string
        }
        SetofOptions: {
          from: "*"
          to: "access_requests"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      respond_partner_verification: {
        Args: {
          p_decision: string
          p_ip_address?: unknown
          p_partner_id: string
          p_user_agent?: string
        }
        Returns: {
          address: string | null
          business_registration_number: string | null
          company_id: string
          contact_email: string | null
          contact_name: string | null
          contact_phone: string | null
          created_at: string
          id: string
          industry: string | null
          name: string
          partner_company_id: string | null
          partner_type: Database["public"]["Enums"]["partner_type"]
          payment_method: Database["public"]["Enums"]["payment_method"]
          payment_term_days: number
          representative_name: string | null
          verification_status: Database["public"]["Enums"]["verification_status"]
          verified_at: string | null
        }
        SetofOptions: {
          from: "*"
          to: "partners"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      get_evidence_inbox: {
        Args: never
        Returns: {
          access_active: boolean
          access_request_id: string
          amount: number
          byte_size: number
          commitment_hash: string
          created_at: string
          data_type: Database["public"]["Enums"]["hash_data_type"]
          expires_at: string
          hash_algorithm: string
          inventory_transaction_id: string
          iv: string
          purpose: string
          sender_company_name: string
          statement_no: string
          storage_path: string
          transaction_date: string
          transfer_id: string
          verification_matched: boolean
          verified_at: string
          wrapped_key: string
        }[]
      }
      record_transfer_verification: {
        Args: {
          p_computed_hash: string
          p_ip_address?: unknown
          p_transfer_id: string
          p_user_agent?: string
        }
        Returns: {
          commitment_hash: string
          matched: boolean
        }[]
      }
      register_public_key: {
        Args: {
          p_ip_address?: unknown
          p_public_key_jwk: Json
          p_user_agent?: string
        }
        Returns: {
          address: string | null
          business_registration_number: string
          company_type: Database["public"]["Enums"]["company_type"]
          created_at: string
          encryption_salt: string | null
          id: string
          industry: string | null
          name: string
          public_key_jwk: Json | null
          public_key_registered_at: string | null
          representative_name: string
          tier: number | null
        }
        SetofOptions: {
          from: "*"
          to: "companies"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      seal_evidence_transfer: {
        Args: {
          p_access_request_id: string
          p_byte_size: number
          p_data_hash_id: string
          p_ip_address?: unknown
          p_iv: string
          p_storage_path: string
          p_user_agent?: string
          p_wrapped_key: string
        }
        Returns: {
          access_request_id: string
          byte_size: number
          created_at: string
          created_by: string
          data_hash_id: string
          id: string
          iv: string
          recipient_company_id: string
          recipient_key_registered_at: string
          sender_company_id: string
          storage_path: string
          verification_hash: string | null
          verification_matched: boolean | null
          verified_at: string | null
          wrapped_key: string
        }
        SetofOptions: {
          from: "*"
          to: "evidence_transfers"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_encryption_salt: {
        Args: { p_ip_address?: unknown; p_salt: string; p_user_agent?: string }
        Returns: string
      }
    }
    Enums: {
      access_request_status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED"
      audit_action:
        | "partner.verification_requested"
        | "partner.verification_confirmed"
        | "inventory.inbound_recorded"
        | "inventory.outbound_recorded"
        | "delivery.confirmation_requested"
        | "delivery.confirmed"
        | "delivery.disputed"
        | "hash.registered"
        | "access.requested"
        | "access.approved"
        | "access.rejected"
        | "access.expired"
        | "verification.succeeded"
        | "verification.failed"
        | "data.transmitted"
        | "key.registered"
        | "transfer.created"
        | "transfer.verified"
        | "transfer.verification_failed"
        | "user.invited"
        | "user.invitation_revoked"
        | "user.joined"
        | "company.registered"
        | "company.business_verified"
        | "tax_invoice.registered"
        | "tax_invoice.matched"
        | "tax_invoice.cross_verified"
        | "company.lookup"
      business_verification_outcome: "matched" | "mismatched" | "api_error"
      company_type: "supplier" | "buyer" | "financial_institution"
      confirmation_method: "in_platform" | "tax_invoice_match" | "manual_upload"
      confirmation_status: "pending" | "confirmed" | "disputed"
      notification_kind:
        | "user.invited"
        | "delivery.confirmation_requested"
        | "partner.verification_requested"
        | "access.requested"
      notification_status: "pending" | "sent" | "failed" | "skipped" | "unknown"
      tax_invoice_role: "supplier" | "buyer"
      hash_data_type:
        | "tax_invoice"
        | "transaction_statement"
        | "promissory_note"
        | "purchase_order"
        | "inventory_record"
      hash_source_type: "inventory_transaction" | "delivery_confirmation"
      item_type: "raw_material" | "wip" | "finished_goods"
      partner_type: "vendor" | "customer" | "both"
      payment_method: "cash" | "promissory_note" | "win_win_payment" | "other"
      transaction_type: "inbound" | "outbound" | "adjustment"
      user_role: "admin" | "staff"
      verification_status: "unverified" | "pending" | "verified"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      access_request_status: ["PENDING", "APPROVED", "REJECTED", "EXPIRED"],
      audit_action: [
        "partner.verification_requested",
        "partner.verification_confirmed",
        "inventory.inbound_recorded",
        "inventory.outbound_recorded",
        "delivery.confirmation_requested",
        "delivery.confirmed",
        "delivery.disputed",
        "hash.registered",
        "access.requested",
        "access.approved",
        "access.rejected",
        "access.expired",
        "verification.succeeded",
        "verification.failed",
        "data.transmitted",
        "key.registered",
        "transfer.created",
        "transfer.verified",
        "transfer.verification_failed",
        "user.invited",
        "user.invitation_revoked",
        "user.joined",
        "company.registered",
        "company.business_verified",
        "tax_invoice.registered",
        "tax_invoice.matched",
        "tax_invoice.cross_verified",
        "company.lookup",
      ],
      business_verification_outcome: ["matched", "mismatched", "api_error"],
      notification_kind: [
        "user.invited",
        "delivery.confirmation_requested",
        "partner.verification_requested",
        "access.requested",
      ],
      notification_status: ["pending", "sent", "failed", "skipped", "unknown"],
      tax_invoice_role: ["supplier", "buyer"],
      company_type: ["supplier", "buyer", "financial_institution"],
      confirmation_method: [
        "in_platform",
        "tax_invoice_match",
        "manual_upload",
      ],
      confirmation_status: ["pending", "confirmed", "disputed"],
      hash_data_type: [
        "tax_invoice",
        "transaction_statement",
        "promissory_note",
        "purchase_order",
        "inventory_record",
      ],
      hash_source_type: ["inventory_transaction", "delivery_confirmation"],
      item_type: ["raw_material", "wip", "finished_goods"],
      partner_type: ["vendor", "customer", "both"],
      payment_method: ["cash", "promissory_note", "win_win_payment", "other"],
      transaction_type: ["inbound", "outbound", "adjustment"],
      user_role: ["admin", "staff"],
      verification_status: ["unverified", "pending", "verified"],
    },
  },
} as const

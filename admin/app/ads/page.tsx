'use client';

import React, { useEffect, useState } from 'react';
import { AdminShell } from '../../components/AdminShell';
import { AdminService, AdCampaign } from '../../services/admin-service';
import { Modal } from '../../components/Modal';
import {
  Megaphone,
  Plus,
  Edit2,
  Trash2,
  ExternalLink,
  Eye,
  MousePointerClick,
  ToggleLeft,
  ToggleRight,
  Loader2,
  Sparkles,
} from 'lucide-react';

export default function AdsManagerPage() {
  const [ads, setAds] = useState<AdCampaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingAd, setEditingAd] = useState<AdCampaign | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Form fields
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [sponsorName, setSponsorName] = useState('Sponsored');
  const [ctaText, setCtaText] = useState('Learn More');
  const [targetUrl, setTargetUrl] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [placement, setPlacement] = useState<'all' | 'home' | 'insights' | 'rewards'>('all');
  const [priority, setPriority] = useState<number>(10);
  const [isActive, setIsActive] = useState<boolean>(true);

  const fetchAds = async () => {
    setLoading(true);
    try {
      const list = await AdminService.getAds();
      setAds(list);
    } catch (err) {
      console.error('Failed to load ads:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAds();
  }, []);

  const openCreateModal = () => {
    setEditingAd(null);
    setTitle('');
    setDescription('');
    setSponsorName('Sponsored');
    setCtaText('Learn More');
    setTargetUrl('https://');
    setImageUrl('');
    setPlacement('all');
    setPriority(10);
    setIsActive(true);
    setErrorMsg(null);
    setIsModalOpen(true);
  };

  const openEditModal = (ad: AdCampaign) => {
    setEditingAd(ad);
    setTitle(ad.title);
    setDescription(ad.description);
    setSponsorName(ad.sponsor_name || 'Sponsored');
    setCtaText(ad.cta_text || 'Learn More');
    setTargetUrl(ad.target_url);
    setImageUrl(ad.image_url || '');
    setPlacement(ad.placement || 'all');
    setPriority(ad.priority || 0);
    setIsActive(ad.is_active);
    setErrorMsg(null);
    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !description.trim() || !targetUrl.trim()) {
      setErrorMsg('Title, description, and target URL are required.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (editingAd) {
        await AdminService.updateAd(editingAd.id, {
          title,
          description,
          sponsor_name: sponsorName,
          cta_text: ctaText,
          target_url: targetUrl,
          image_url: imageUrl.trim() || null,
          placement,
          priority: Number(priority) || 0,
          is_active: isActive,
        });
      } else {
        await AdminService.createAd({
          title,
          description,
          sponsor_name: sponsorName,
          cta_text: ctaText,
          target_url: targetUrl,
          image_url: imageUrl.trim() || null,
          placement,
          priority: Number(priority) || 0,
          is_active: isActive,
        });
      }
      setIsModalOpen(false);
      await fetchAds();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save ad campaign.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggle = async (ad: AdCampaign) => {
    const nextState = !ad.is_active;
    setAds((prev) => prev.map((a) => (a.id === ad.id ? { ...a, is_active: nextState } : a)));
    const ok = await AdminService.toggleAd(ad.id, nextState);
    if (!ok) {
      setAds((prev) => prev.map((a) => (a.id === ad.id ? { ...a, is_active: ad.is_active } : a)));
    }
  };

  const handleDelete = async (id: string) => {
    const ok = await AdminService.deleteAd(id);
    if (ok) {
      setAds((prev) => prev.filter((a) => a.id !== id));
    }
  };

  const activeCount = ads.filter((a) => a.is_active).length;
  const totalImpressions = ads.reduce((sum, a) => sum + (a.impressions_count || 0), 0);
  const totalClicks = ads.reduce((sum, a) => sum + (a.clicks_count || 0), 0);
  const avgCtr =
    totalImpressions > 0 ? ((totalClicks / totalImpressions) * 100).toFixed(2) : '0.00';

  return (
    <AdminShell>
      <div className="space-y-6">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2.5">
              <Megaphone className="w-6 h-6 text-[#38BDF8]" />
              Ads & Promotions
            </h1>
            <p className="text-sm text-[#8A94A6] mt-1">
              Create, run, and pause sponsored ads displayed inside the mobile app.
            </p>
          </div>
          <button
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#38BDF8] to-[#10B981] text-[#08090D] font-semibold text-sm hover:opacity-90 transition-opacity shadow-lg shadow-cyan-500/20"
          >
            <Plus className="w-4 h-4" />
            Run New Ad
          </button>
        </div>

        {/* Summary KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-[#12141D] border border-[#1E2230] rounded-2xl p-4">
            <p className="text-xs font-mono uppercase text-[#8A94A6]">Active Campaigns</p>
            <p className="text-2xl font-bold text-[#10B981] mt-1">{activeCount}</p>
            <p className="text-xs text-[#64748B] mt-1">{ads.length} total campaigns</p>
          </div>
          <div className="bg-[#12141D] border border-[#1E2230] rounded-2xl p-4">
            <p className="text-xs font-mono uppercase text-[#8A94A6]">Impressions</p>
            <p className="text-2xl font-bold text-white mt-1">{totalImpressions.toLocaleString()}</p>
            <p className="text-xs text-[#64748B] mt-1">In-app views</p>
          </div>
          <div className="bg-[#12141D] border border-[#1E2230] rounded-2xl p-4">
            <p className="text-xs font-mono uppercase text-[#8A94A6]">Total Clicks</p>
            <p className="text-2xl font-bold text-[#38BDF8] mt-1">{totalClicks.toLocaleString()}</p>
            <p className="text-xs text-[#64748B] mt-1">CTA taps</p>
          </div>
          <div className="bg-[#12141D] border border-[#1E2230] rounded-2xl p-4">
            <p className="text-xs font-mono uppercase text-[#8A94A6]">Average CTR</p>
            <p className="text-2xl font-bold text-white mt-1">{avgCtr}%</p>
            <p className="text-xs text-[#64748B] mt-1">Click-through rate</p>
          </div>
        </div>

        {/* Campaigns List */}
        {loading ? (
          <div className="flex items-center justify-center py-20 text-[#8A94A6]">
            <Loader2 className="w-6 h-6 animate-spin mr-2" />
            Loading ad campaigns...
          </div>
        ) : ads.length === 0 ? (
          <div className="bg-[#12141D] border border-[#1E2230] rounded-2xl p-12 text-center">
            <Sparkles className="w-10 h-10 text-[#38BDF8] mx-auto mb-3 opacity-80" />
            <h3 className="text-lg font-semibold text-white">No Ad Campaigns Yet</h3>
            <p className="text-sm text-[#8A94A6] mt-1 max-w-md mx-auto">
              Create your first sponsored ad to display in the mobile app&apos;s Sponsored section.
            </p>
            <button
              onClick={openCreateModal}
              className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1E2230] text-white text-sm font-medium hover:bg-[#272D3F]"
            >
              <Plus className="w-4 h-4" />
              Create First Ad
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {ads.map((ad) => {
              const ctr =
                ad.impressions_count > 0
                  ? ((ad.clicks_count / ad.impressions_count) * 100).toFixed(1)
                  : '0.0';
              return (
                <div
                  key={ad.id}
                  className="bg-[#12141D] border border-[#1E2230] rounded-2xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`text-[10px] font-mono uppercase font-bold px-2 py-0.5 rounded-full border ${
                            ad.is_active
                              ? 'bg-emerald-500/15 text-[#10B981] border-emerald-500/30'
                              : 'bg-slate-500/15 text-[#8A94A6] border-slate-500/30'
                          }`}
                        >
                          {ad.is_active ? 'Running' : 'Paused'}
                        </span>
                        <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-cyan-500/10 text-[#38BDF8] border border-cyan-500/20">
                          Placement: {ad.placement}
                        </span>
                        <span className="text-[10px] font-mono text-[#8A94A6]">
                          {ad.sponsor_name}
                        </span>
                      </div>

                      <button
                        onClick={() => handleToggle(ad)}
                        className="text-[#8A94A6] hover:text-white transition-colors"
                        title={ad.is_active ? 'Pause Ad' : 'Run Ad'}
                      >
                        {ad.is_active ? (
                          <ToggleRight className="w-7 h-7 text-[#10B981]" />
                        ) : (
                          <ToggleLeft className="w-7 h-7 text-[#64748B]" />
                        )}
                      </button>
                    </div>

                    <div className="flex gap-3 items-start">
                      {ad.image_url && (
                        <img
                          src={ad.image_url}
                          alt={ad.title}
                          className="w-16 h-16 rounded-xl object-cover border border-[#1E2230] flex-shrink-0"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <h3 className="text-base font-bold text-white truncate">{ad.title}</h3>
                        <p className="text-xs text-[#8A94A6] mt-1 line-clamp-2">{ad.description}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 text-xs text-[#38BDF8] truncate">
                      <ExternalLink className="w-3.5 h-3.5 flex-shrink-0" />
                      <span className="truncate">{ad.target_url}</span>
                      <span className="text-[#64748B]">•</span>
                      <span className="text-white font-medium">{ad.cta_text}</span>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[#1E2230] flex items-center justify-between">
                    <div className="flex items-center gap-4 text-xs text-[#8A94A6]">
                      <span className="inline-flex items-center gap-1">
                        <Eye className="w-3.5 h-3.5" />
                        {ad.impressions_count}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MousePointerClick className="w-3.5 h-3.5" />
                        {ad.clicks_count} ({ctr}%)
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => openEditModal(ad)}
                        className="p-2 rounded-lg text-[#8A94A6] hover:text-white hover:bg-[#1E2230] transition-colors"
                        title="Edit Ad"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDelete(ad.id)}
                        className="p-2 rounded-lg text-[#8A94A6] hover:text-red-400 hover:bg-red-500/10 transition-colors"
                        title="Delete Ad"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Edit Ad Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingAd ? 'Edit Ad Campaign' : 'Run New Ad Campaign'}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs">
              {errorMsg}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#8A94A6] mb-1">Ad Title *</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Master Deep Work Today"
              className="w-full px-3 py-2 rounded-xl bg-[#08090D] border border-[#1E2230] text-white text-sm focus:outline-none focus:border-[#38BDF8]"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#8A94A6] mb-1">Description *</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              placeholder="Short promotional copy shown in the app..."
              className="w-full px-3 py-2 rounded-xl bg-[#08090D] border border-[#1E2230] text-white text-sm focus:outline-none focus:border-[#38BDF8]"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#8A94A6] mb-1">Sponsor Label</label>
              <input
                type="text"
                value={sponsorName}
                onChange={(e) => setSponsorName(e.target.value)}
                placeholder="Sponsored"
                className="w-full px-3 py-2 rounded-xl bg-[#08090D] border border-[#1E2230] text-white text-sm focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#8A94A6] mb-1">CTA Button Text</label>
              <input
                type="text"
                value={ctaText}
                onChange={(e) => setCtaText(e.target.value)}
                placeholder="Learn More"
                className="w-full px-3 py-2 rounded-xl bg-[#08090D] border border-[#1E2230] text-white text-sm focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#8A94A6] mb-1">Target URL *</label>
            <input
              type="url"
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              placeholder="https://example.com"
              className="w-full px-3 py-2 rounded-xl bg-[#08090D] border border-[#1E2230] text-white text-sm focus:outline-none focus:border-[#38BDF8]"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#8A94A6] mb-1">
              Banner / Thumbnail Image URL (optional)
            </label>
            <input
              type="url"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="https://example.com/banner.png"
              className="w-full px-3 py-2 rounded-xl bg-[#08090D] border border-[#1E2230] text-white text-sm focus:outline-none focus:border-[#38BDF8]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#8A94A6] mb-1">App Placement</label>
              <select
                value={placement}
                onChange={(e) => setPlacement(e.target.value as any)}
                className="w-full px-3 py-2 rounded-xl bg-[#08090D] border border-[#1E2230] text-white text-sm focus:outline-none focus:border-[#38BDF8]"
              >
                <option value="all">All Screens</option>
                <option value="home">Home Screen</option>
                <option value="rewards">Rewards Screen</option>
                <option value="insights">Insights Screen</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#8A94A6] mb-1">Priority</label>
              <input
                type="number"
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl bg-[#08090D] border border-[#1E2230] text-white text-sm focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="w-4 h-4 rounded accent-[#10B981]"
            />
            <span className="text-sm text-white">Run ad immediately in mobile app</span>
          </label>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              className="px-4 py-2 rounded-xl bg-[#1E2230] text-[#8A94A6] hover:text-white text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-xl bg-gradient-to-r from-[#38BDF8] to-[#10B981] text-[#08090D] font-semibold text-sm hover:opacity-90 disabled:opacity-50"
            >
              {submitting ? 'Saving...' : editingAd ? 'Save Changes' : 'Launch Ad'}
            </button>
          </div>
        </form>
      </Modal>
    </AdminShell>
  );
}

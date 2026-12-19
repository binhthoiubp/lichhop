import React, { useCallback, useEffect, useState } from 'react';
import {
  Vote,
  Plus,
  Lock,
  Unlock,
  Trash2,
  RefreshCw,
  CheckCircle2,
  EyeOff,
  Eye,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../services/apiClient';
import { formatTimestampVn } from '../utils/dateUtils';

const DEFAULT_OPTIONS = ['Tán thành', 'Không tán thành', 'Không ý kiến'];

/**
 * Tab Biểu quyết trực tuyến dành cho Đại biểu nội bộ (đã đăng nhập + 2FA):
 * - Hỗ trợ nhiều nội dung biểu quyết trong 1 cuộc họp
 * - 3 phương án chuẩn hành chính (hoặc tùy chỉnh thêm/bớt)
 * - Hỗ trợ Công khai hoặc Bỏ phiếu kín
 * - Khóa cứng mỗi tài khoản nội bộ chỉ được bỏ 1 phiếu / nội dung
 * - Biểu đồ thanh tỷ lệ % trực quan + nút Mở / Chốt kết quả
 */
export default function VotingPanel({ meetingId, canManage, isClosed }) {
  const [votes, setVotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Form tạo nội dung biểu quyết
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [isSecret, setIsSecret] = useState(false);
  const [options, setOptions] = useState([...DEFAULT_OPTIONS]);
  const [submitting, setSubmitting] = useState(false);

  // Lựa chọn tạm của đại biểu trước khi bấm Xác nhận bỏ phiếu
  const [draftChoice, setDraftChoice] = useState({}); // { [voteId]: optionId }
  const [castingId, setCastingId] = useState('');

  // Xem chi tiết phiếu công khai
  const [ballotModal, setBallotModal] = useState(null); // { vote, ballots }
  const [loadingBallots, setLoadingBallots] = useState(false);

  const loadVotes = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest('/api/meetings/votes', {
        method: 'POST',
        body: { action: 'list', meetingId },
      });
      setVotes(res.votes || []);
    } catch (err) {
      setError(err.message || 'Không thể tải danh sách biểu quyết.');
    } finally {
      setLoading(false);
    }
  }, [meetingId]);

  useEffect(() => {
    loadVotes();
  }, [loadVotes]);

  const handleCreateVote = async (e) => {
    e.preventDefault();
    const cleanOpts = options.map((s) => s.trim()).filter(Boolean);
    if (cleanOpts.length < 2) {
      setError('Vui lòng nhập ít nhất 2 phương án biểu quyết.');
      return;
    }
    setSubmitting(true);
    setError('');
    setSuccess('');
    try {
      await apiRequest('/api/meetings/votes', {
        method: 'POST',
        body: {
          action: 'create',
          meetingId,
          title: title.trim(),
          description: description.trim(),
          isSecret,
          options: cleanOpts,
        },
      });
      setTitle('');
      setDescription('');
      setIsSecret(false);
      setOptions([...DEFAULT_OPTIONS]);
      setCreateOpen(false);
      setSuccess('Đã tạo nội dung biểu quyết mới & ghi Audit Log.');
      await loadVotes();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCastVote = async (vote) => {
    const chosenId = draftChoice[vote.id];
    if (!chosenId) {
      setError('Vui lòng chọn 1 phương án trước khi xác nhận bỏ phiếu.');
      return;
    }
    const optObj = (vote.options || []).find((o) => o.id === chosenId);
    if (
      !window.confirm(
        `Xác nhận bỏ phiếu "${optObj?.label || ''}" cho nội dung:\n"${vote.title}"?\n(Lưu ý: Mỗi đại biểu chỉ được biểu quyết 1 lần duy nhất và không thể thay đổi sau khi xác nhận.)`
      )
    ) {
      return;
    }
    setCastingId(vote.id);
    setError('');
    setSuccess('');
    try {
      const res = await apiRequest('/api/meetings/votes', {
        method: 'POST',
        body: { action: 'cast', meetingId, voteId: vote.id, optionId: chosenId },
      });
      setSuccess(res.message || 'Đã ghi nhận phiếu biểu quyết.');
      await loadVotes();
    } catch (err) {
      setError(err.message);
    } finally {
      setCastingId('');
    }
  };

  const handleToggleStatus = async (vote) => {
    const nextStatus = vote.status === 'open' ? 'closed' : 'open';
    const msg =
      nextStatus === 'closed'
        ? `Chốt kết quả biểu quyết "${vote.title}"? Sau khi chốt, đại biểu sẽ không thể bỏ phiếu thêm.`
        : `Mở lại biểu quyết "${vote.title}" để đại biểu chưa bỏ phiếu tiếp tục biểu quyết?`;
    if (!window.confirm(msg)) return;
    setError('');
    setSuccess('');
    try {
      await apiRequest('/api/meetings/votes', {
        method: 'POST',
        body: { action: 'toggle_status', meetingId, voteId: vote.id, nextStatus },
      });
      setSuccess(nextStatus === 'closed' ? 'Đã chốt kết quả biểu quyết.' : 'Đã mở lại biểu quyết.');
      await loadVotes();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDeleteVote = async (vote) => {
    if (!window.confirm(`Xác nhận xóa nội dung biểu quyết "${vote.title}" cùng toàn bộ phiếu đã bỏ?`)) return;
    setError('');
    setSuccess('');
    try {
      await apiRequest('/api/meetings/votes', {
        method: 'POST',
        body: { action: 'delete', meetingId, voteId: vote.id },
      });
      setSuccess('Đã xóa nội dung biểu quyết & ghi Audit Log.');
      await loadVotes();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleViewPublicBallots = async (vote) => {
    setLoadingBallots(true);
    setError('');
    try {
      const res = await apiRequest('/api/meetings/votes', {
        method: 'POST',
        body: { action: 'list_ballots', meetingId, voteId: vote.id },
      });
      setBallotModal({ vote, ballots: res.ballots || [] });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingBallots(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Thanh hành động đầu Tab */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-slate-500">
          Chỉ dành cho <strong>Đại biểu nội bộ (đã đăng nhập)</strong> — mỗi tài khoản được bỏ <strong>1 phiếu duy nhất</strong> cho từng nội dung.
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={loadVotes} className="btn-secondary py-1.5 px-3 text-xs">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Cập nhật kết quả
          </button>
          {canManage && !isClosed && (
            <button type="button" onClick={() => setCreateOpen(true)} className="btn-primary py-1.5 px-3 text-xs">
              <Plus className="h-3.5 w-3.5" /> Tạo nội dung biểu quyết
            </button>
          )}
        </div>
      </div>

      {error && <div className="rounded-xl bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700">{error}</div>}
      {success && <div className="rounded-xl bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">{success}</div>}

      {loading && votes.length === 0 && (
        <div className="card p-8 text-center text-xs text-slate-400">Đang tải danh sách biểu quyết...</div>
      )}

      {!loading && votes.length === 0 && (
        <div className="card flex flex-col items-center justify-center p-10 text-center space-y-2">
          <Vote className="h-9 w-9 text-slate-300" />
          <div className="text-sm font-bold text-slate-700">Chưa có nội dung biểu quyết nào</div>
          <p className="text-xs text-slate-400">
            {canManage
              ? 'Bấm nút "Tạo nội dung biểu quyết" ở góc trên để thêm nội dung cho đại biểu bỏ phiếu.'
              : 'Thư ký cuộc họp chưa tạo nội dung biểu quyết.'}
          </p>
        </div>
      )}

      {/* Danh sách các nội dung biểu quyết */}
      <div className="space-y-4">
        {votes.map((v, idx) => {
          const total = Number(v.totalBallots) || 0;
          const isOpen = v.status === 'open' && !isClosed;
          const myVote = v.myVote;

          return (
            <div key={v.id} className="card p-5 space-y-4">
              {/* Tiêu đề & trạng thái */}
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-gov-100 px-2.5 py-0.5 text-[11px] font-extrabold text-gov-800">
                      Nội dung #{idx + 1}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        v.status === 'open' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {v.status === 'open' ? 'Đang mở biểu quyết' : 'Đã chốt kết quả'}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        v.isSecret ? 'bg-purple-100 text-purple-800' : 'bg-blue-100 text-blue-800'
                      }`}
                    >
                      {v.isSecret ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                      {v.isSecret ? 'Bỏ phiếu kín' : 'Công khai'}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                      Tổng: <strong>{total}</strong> phiếu
                    </span>
                  </div>
                  <h3 className="text-base font-extrabold text-slate-900">{v.title}</h3>
                  {v.description && <p className="text-xs text-slate-600">{v.description}</p>}
                </div>

                {canManage && !isClosed && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleToggleStatus(v)}
                      className="btn-secondary py-1.5 px-2.5 text-xs"
                    >
                      {v.status === 'open' ? (
                        <>
                          <Lock className="h-3.5 w-3.5 text-amber-700" /> Chốt kết quả
                        </>
                      ) : (
                        <>
                          <Unlock className="h-3.5 w-3.5 text-emerald-700" /> Mở lại
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteVote(v)}
                      className="rounded-xl border border-slate-200 p-1.5 text-red-600 hover:bg-red-50"
                      title="Xóa nội dung biểu quyết"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>

              {/* Khu vực bỏ phiếu của Đại biểu nội bộ */}
              {myVote ? (
                <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                  <div>
                    <strong>Bạn đã biểu quyết:</strong>{' '}
                    <span className="rounded-md bg-white px-2 py-0.5 font-extrabold text-emerald-800 border border-emerald-200">
                      {myVote.optionLabel}
                    </span>
                    {myVote.votedAtMs && (
                      <span className="ml-2 text-emerald-700">({formatTimestampVn(myVote.votedAtMs)})</span>
                    )}
                  </div>
                </div>
              ) : isOpen ? (
                <div className="rounded-2xl border border-gov-200 bg-gov-50/40 p-4 space-y-3">
                  <div className="text-xs font-bold text-gov-900">Chọn phương án biểu quyết của bạn:</div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {(v.options || []).map((opt) => {
                      const selected = draftChoice[v.id] === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDraftChoice((prev) => ({ ...prev, [v.id]: opt.id }))}
                          className={`rounded-xl border px-3.5 py-2.5 text-left text-xs font-bold transition ${
                            selected
                              ? 'border-gov-700 bg-gov-700 text-white shadow-sm'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-gov-400 hover:bg-gov-50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={!draftChoice[v.id] || castingId === v.id}
                      onClick={() => handleCastVote(v)}
                      className="btn-primary py-2 text-xs"
                    >
                      <Vote className="h-4 w-4" />
                      {castingId === v.id ? 'Đang gửi phiếu...' : 'Xác nhận bỏ phiếu'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl bg-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-500">
                  Biểu quyết đã kết thúc — bạn chưa tham gia bỏ phiếu cho nội dung này.
                </div>
              )}

              {/* Biểu đồ thanh tỷ lệ % kết quả */}
              <div className="space-y-2.5 border-t border-slate-100 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-slate-700">Kết quả kiểm phiếu ({total} phiếu)</span>
                  {!v.isSecret && total > 0 && (
                    <button
                      type="button"
                      disabled={loadingBallots}
                      onClick={() => handleViewPublicBallots(v)}
                      className="inline-flex items-center gap-1 font-bold text-gov-700 hover:underline"
                    >
                      <Users className="h-3.5 w-3.5" /> Xem danh sách công khai
                    </button>
                  )}
                  {v.isSecret && (
                    <span className="text-[11px] italic text-purple-700">
                      Bỏ phiếu kín — ẩn danh tính người bỏ phiếu
                    </span>
                  )}
                </div>

                <div className="space-y-2">
                  {(v.options || []).map((opt, oIdx) => {
                    const cnt = Number(v.counts?.[opt.id]) || 0;
                    const pct = total > 0 ? Math.round((cnt / total) * 1000) / 10 : 0;
                    const barColor =
                      oIdx === 0
                        ? 'bg-emerald-600'
                        : oIdx === 1
                        ? 'bg-red-500'
                        : oIdx === 2
                        ? 'bg-amber-500'
                        : 'bg-gov-600';

                    return (
                      <div key={opt.id} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-800">{opt.label}</span>
                          <span className="font-mono font-bold text-slate-700">
                            {cnt} phiếu ({pct}%)
                          </span>
                        </div>
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${barColor}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Modal tạo nội dung biểu quyết mới */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <form onSubmit={handleCreateVote} className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
                <Vote className="h-5 w-5 text-gov-700" /> Tạo nội dung biểu quyết
              </h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-xl p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-bold text-slate-700">Nội dung biểu quyết *</label>
                <input
                  required
                  className="input-field"
                  placeholder="VD: Thông qua dự thảo Nghị quyết phát triển KTXH tháng 12..."
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>

              <div>
                <label className="mb-1 block font-semibold text-slate-600">Mô tả / Ghi chú thêm (tùy chọn)</label>
                <textarea
                  rows={2}
                  className="input-field"
                  placeholder="Thông tin tóm tắt dự thảo cần biểu quyết..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              <div>
                <label className="mb-1 block font-bold text-slate-700">Hình thức bỏ phiếu</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { secret: false, label: 'Biểu quyết Công khai', desc: 'Hiển thị ai chọn phương án nào', icon: Eye },
                    { secret: true, label: 'Bỏ phiếu kín', desc: 'Ẩn hoàn toàn danh tính, chỉ thống kê %', icon: EyeOff },
                  ].map((mode) => {
                    const Icon = mode.icon;
                    const active = isSecret === mode.secret;
                    return (
                      <button
                        key={String(mode.secret)}
                        type="button"
                        onClick={() => setIsSecret(mode.secret)}
                        className={`rounded-xl border p-3 text-left transition ${
                          active
                            ? 'border-gov-600 bg-gov-50 text-gov-900 shadow-sm'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-bold">
                          <Icon className="h-3.5 w-3.5" /> {mode.label}
                        </div>
                        <div className="mt-0.5 text-[11px] opacity-80">{mode.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-700">Các phương án lựa chọn (tối thiểu 2)</label>
                  <button
                    type="button"
                    onClick={() => setOptions((prev) => [...prev, ''])}
                    className="font-bold text-gov-700 hover:underline"
                  >
                    + Thêm phương án
                  </button>
                </div>
                {options.map((opt, idx) => (
                  <div key={idx} className="flex gap-2">
                    <input
                      required
                      className="input-field py-2 text-xs"
                      placeholder={`Phương án ${idx + 1}`}
                      value={opt}
                      onChange={(e) => setOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))}
                    />
                    {options.length > 2 && (
                      <button
                        type="button"
                        onClick={() => setOptions((prev) => prev.filter((_, i) => i !== idx))}
                        className="rounded-xl px-2 text-red-500 hover:bg-red-50"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary py-2 text-xs">
                Hủy
              </button>
              <button type="submit" disabled={submitting} className="btn-primary py-2 text-xs">
                <Plus className="h-4 w-4" /> {submitting ? 'Đang tạo...' : 'Tạo & Mở biểu quyết'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal xem chi tiết người biểu quyết (chỉ với biểu quyết Công khai) */}
      {ballotModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <div className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-extrabold text-slate-900">
                  Danh sách biểu quyết công khai ({ballotModal.ballots.length} phiếu)
                </h3>
                <p className="truncate text-xs text-slate-500">{ballotModal.vote.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setBallotModal(null)}
                className="rounded-xl p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-auto divide-y divide-slate-100">
              {ballotModal.ballots.map((b, i) => (
                <div key={b.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900">
                      {i + 1}. {b.fullName}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {[b.title, b.unitName].filter(Boolean).join(' • ') || 'Đại biểu nội bộ'}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="rounded-full bg-gov-50 px-2.5 py-1 font-bold text-gov-800">{b.optionLabel}</span>
                    {b.votedAtMs && (
                      <div className="mt-0.5 text-[10px] text-slate-400">{formatTimestampVn(b.votedAtMs)}</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// No application data crosses this process boundary. Only a verified operation
// may emit the success marker, never a window message or an exit code alone.
#include <windows.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Security.Credentials.UI.h>
#include <UserConsentVerifierInterop.h>
#include <cstdio>

int main() try {
    using namespace winrt;
    using namespace winrt::Windows::Security::Credentials::UI;
    using Operation = winrt::Windows::Foundation::IAsyncOperation<UserConsentVerificationResult>;
    init_apartment(apartment_type::single_threaded);
    auto factory = get_activation_factory<UserConsentVerifier, ::IUserConsentVerifierInterop>();
    HWND owner = CreateWindowExW(WS_EX_TOOLWINDOW, L"STATIC", L"mwTasky",
        WS_POPUP, 0, 0, 1, 1, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
    if (!owner) return 1;
    ShowWindow(owner, SW_SHOW);
    SetForegroundWindow(owner);
    Operation op{nullptr};
    hstring prompt{L"mwTasky — подтвердите просмотр полного ключа подключения"};
    check_hresult(factory->RequestVerificationForWindowAsync(owner,
        reinterpret_cast<HSTRING>(get_abi(prompt)), guid_of<Operation>(), put_abi(op)));
    op.Completed([thread=GetCurrentThreadId()](auto const&, auto) {
        PostThreadMessageW(thread, WM_APP, 0, 0);
    });
    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0)>0) {
        if (!msg.hwnd && msg.message==WM_APP) break;
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    if (op.Status()!=winrt::Windows::Foundation::AsyncStatus::Completed) return 1;
    const auto result=op.GetResults();
    DestroyWindow(owner);
    if (result==UserConsentVerificationResult::Canceled) return 2;
    if (result!=UserConsentVerificationResult::Verified) return 1;
    std::puts("verified");
    return 0;
} catch (...) { return 1; }

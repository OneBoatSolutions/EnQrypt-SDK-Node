//! One function for Node, on Windows only: `openPipe(path, owner)` connects to a named pipe, and
//! gives the connection to Node only if the account `owner` made the pipe.
//!
//! The check is on the open connection itself. Looking at the pipe first and connecting after
//! would leave a moment in which another program could take its place.
//!
//! It gives a number: a file descriptor for `new net.Socket({ fd })`, or one below zero:
//! `NOT_THE_OWNER`, or a Windows error with a minus sign.

#![cfg(windows)]

use core::ffi::{CStr, c_char, c_int, c_void};
use core::ptr;
use std::os::windows::io::{AsRawHandle, FromRawHandle, IntoRawHandle, OwnedHandle, RawHandle};

/// Not a Windows error: those are smaller.
const NOT_THE_OWNER: i32 = -0x10000;

/// Read, write and wait. The engine's pipe refuses a client that asks for more.
const ACCESS: u32 = 0x12019B;
const OPEN_EXISTING: u32 = 3;
/// Node reads and writes at the same time.
const FILE_FLAG_OVERLAPPED: u32 = 0x4000_0000;
/// The other side may see who we are, but not act as us.
const IDENTIFICATION_ONLY: u32 = 0x0010_0000 | 0x0001_0000;
const OWNER_SECURITY_INFORMATION: u32 = 1;
const INVALID_HANDLE_VALUE: RawHandle = -1isize as RawHandle;

/// Longer than any pipe's name (256) and any SID as text (184).
const LONGEST_TEXT: usize = 300;

#[link(name = "kernel32")]
unsafe extern "system" {
    fn CreateFileW(
        name: *const u16,
        access: u32,
        share: u32,
        security: *const c_void,
        creation: u32,
        flags: u32,
        template: RawHandle,
    ) -> RawHandle;
    fn GetLastError() -> u32;
    fn GetModuleHandleW(name: *const u16) -> *mut c_void;
    fn GetProcAddress(module: *mut c_void, name: *const c_char) -> *const c_void;
    fn LocalFree(memory: *mut c_void) -> *mut c_void;
}

#[link(name = "advapi32")]
unsafe extern "system" {
    fn ConvertStringSidToSidW(text: *const u16, sid: *mut *mut c_void) -> i32;
    fn EqualSid(one: *const c_void, other: *const c_void) -> i32;
    fn GetKernelObjectSecurity(
        handle: RawHandle,
        what: u32,
        out: *mut c_void,
        size: u32,
        needed: *mut u32,
    ) -> i32;
    fn GetSecurityDescriptorOwner(
        descriptor: *const c_void,
        owner: *mut *mut c_void,
        defaulted: *mut i32,
    ) -> i32;
}

fn last_error() -> i32 {
    // SAFETY: it has no conditions.
    let error = unsafe { GetLastError() };
    // Never 0, which would look like a file descriptor.
    -(i32::try_from(error).unwrap_or(1).max(1))
}

/// `path` and `owner` end with a zero.
fn open(path: &[u16], owner: &[u16]) -> Result<OwnedHandle, i32> {
    debug_assert!(path.last() == Some(&0) && owner.last() == Some(&0));
    // SAFETY: the name ends with a zero, and the empty pointers are allowed.
    let pipe = unsafe {
        CreateFileW(
            path.as_ptr(),
            ACCESS,
            0,
            ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_OVERLAPPED | IDENTIFICATION_ONLY,
            ptr::null_mut(),
        )
    };
    if pipe == INVALID_HANDLE_VALUE {
        return Err(last_error());
    }
    // SAFETY: a new handle that only we own. It is closed when it is dropped.
    let pipe = unsafe { OwnedHandle::from_raw_handle(pipe) };
    if is_owner(&pipe, owner)? {
        Ok(pipe)
    } else {
        Err(NOT_THE_OWNER)
    }
}

fn is_owner(pipe: &OwnedHandle, owner: &[u16]) -> Result<bool, i32> {
    let mut wanted = ptr::null_mut();
    // SAFETY: the text ends with a zero, and `wanted` is ours to write to.
    if unsafe { ConvertStringSidToSidW(owner.as_ptr(), &mut wanted) } == 0 {
        return Err(last_error());
    }
    // Room for a descriptor with only an owner: 20 bytes, and 68 for the longest SID.
    let mut descriptor = [0u32; 32];
    let (mut found, mut defaulted, mut needed) = (ptr::null_mut(), 0, 0);
    // SAFETY: an open handle with the right to read this, and buffers of the sizes given.
    // `found` points into `descriptor`, and is only used while both are there.
    let result = unsafe {
        if GetKernelObjectSecurity(
            pipe.as_raw_handle(),
            OWNER_SECURITY_INFORMATION,
            descriptor.as_mut_ptr().cast(),
            size_of_val(&descriptor) as u32,
            &mut needed,
        ) == 0
            || GetSecurityDescriptorOwner(descriptor.as_ptr().cast(), &mut found, &mut defaulted)
                == 0
        {
            Err(last_error())
        } else {
            Ok(!found.is_null() && EqualSid(found, wanted) != 0)
        }
    };
    // SAFETY: Windows made it for us, and nobody uses it any more.
    unsafe { LocalFree(wanted) };
    result
}

// What follows is Node-API (https://nodejs.org/api/n-api.html), version 1.

type Env = *mut c_void;
type Value = *mut c_void;
type Info = *mut c_void;
type Status = c_int;
type Callback = unsafe extern "C" fn(Env, Info) -> Value;

/// A function of the running program: Node, under whatever name.
///
/// # Safety
/// `T` must be the type of a pointer to that function.
unsafe fn host<T: Copy>(name: &CStr) -> Option<T> {
    const { assert!(size_of::<T>() == size_of::<*const c_void>()) };
    // SAFETY: no name means the program itself, and `name` ends with a zero.
    let address = unsafe { GetProcAddress(GetModuleHandleW(ptr::null()), name.as_ptr()) };
    // SAFETY: the caller says that it is one, and the sizes are the same.
    (!address.is_null()).then(|| unsafe { core::mem::transmute_copy(&address) })
}

/// Node calls this when it loads the file. The exports are the function itself.
///
/// # Safety
/// Only Node may call it.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn napi_register_module_v1(env: Env, _exports: Value) -> Value {
    type Create = unsafe extern "C" fn(
        Env,
        *const c_char,
        usize,
        Callback,
        *mut c_void,
        *mut Value,
    ) -> Status;
    let mut function = ptr::null_mut();
    // SAFETY: the type is the one in Node's documentation, and `env` is Node's.
    unsafe {
        if let Some(create) = host::<Create>(c"napi_create_function") {
            create(
                env,
                c"openPipe".as_ptr(),
                8,
                open_pipe,
                ptr::null_mut(),
                &mut function,
            );
        }
    }
    function
}

/// `openPipe(path, owner)`. Wrong arguments give `undefined`.
unsafe extern "C" fn open_pipe(env: Env, info: Info) -> Value {
    // SAFETY: Node called us with these two.
    unsafe { answer(env, info) }.unwrap_or(ptr::null_mut())
}

/// # Safety
/// `env` and `info` must be the ones that Node gave to the running callback.
unsafe fn answer(env: Env, info: Info) -> Option<Value> {
    type Arguments = unsafe extern "C" fn(
        Env,
        Info,
        *mut usize,
        *mut Value,
        *mut Value,
        *mut *mut c_void,
    ) -> Status;
    type NewNumber = unsafe extern "C" fn(Env, i32, *mut Value) -> Status;
    type ToDescriptor = unsafe extern "C" fn(RawHandle) -> c_int;

    // SAFETY: the types are the ones in Node's and libuv's documentation, `env` and `info` are
    // Node's, and every pointer is to a variable of ours with the size that is given.
    unsafe {
        let arguments: Arguments = host(c"napi_get_cb_info")?;
        let new_number: NewNumber = host(c"napi_create_int32")?;
        // Node's own C library must make the descriptor: it is only a number in that library.
        let to_descriptor: ToDescriptor = host(c"uv_open_osfhandle")?;

        let (mut count, mut values) = (2, [ptr::null_mut(); 2]);
        let none: *mut *mut c_void = ptr::null_mut();
        if arguments(env, info, &mut count, values.as_mut_ptr(), none, none) != 0 {
            return None;
        }
        let (path, owner) = (text(env, values[0])?, text(env, values[1])?);
        let result = match open(&path, &owner) {
            Ok(pipe) => {
                let pipe = pipe.into_raw_handle();
                let descriptor = to_descriptor(pipe);
                if descriptor < 0 {
                    drop(OwnedHandle::from_raw_handle(pipe)); // still ours
                    -1
                } else {
                    descriptor
                }
            }
            Err(error) => error,
        };
        let mut value = ptr::null_mut();
        (new_number(env, result, &mut value) == 0).then_some(value)
    }
}

/// A JavaScript text, with a zero at the end. `None` if it isn't one, or is too long.
///
/// # Safety
/// `env` and `value` must be Node's, in the running callback.
unsafe fn text(env: Env, value: Value) -> Option<[u16; LONGEST_TEXT]> {
    type GetText = unsafe extern "C" fn(Env, Value, *mut u16, usize, *mut usize) -> Status;
    let mut out = [0; LONGEST_TEXT];
    let mut length = 0;
    // SAFETY: the type is the one in Node's documentation. Node writes `LONGEST_TEXT` units at
    // most, the last of them a zero.
    let status = unsafe {
        let get: GetText = host(c"napi_get_value_string_utf16")?;
        get(env, value, out.as_mut_ptr(), LONGEST_TEXT, &mut length)
    };
    // One that fills it may have been cut short. A zero in it would do the same to Windows.
    (status == 0 && length < LONGEST_TEXT - 1 && !out[..length].contains(&0)).then_some(out)
}
